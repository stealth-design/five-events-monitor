import { SITE } from './config';
import { descriptionProblems, findDateMentions, shownDateProblem, weekdayProblems } from './dates';
import { pageMeta, startTime } from './details';
import { bookingCopyProblems } from './bookingcopy';
import { destinationName } from './hub';
import { checkLinks, isBad } from './links';
import { clean } from './scrape';
import { sameCopy, sameWording } from './wording';
import type { EventRecord, LinkResult, Problem } from './types';
import { fetchPage, isoFromSlug, nameMatch, pool, stripHidden, toLink, type Fetched } from './venue';

/**
 * Festive site: each homepage card is compared with the page it opens.
 *  - its own festive event page: title, date + weekday, lowest price, description (and the page's
 *    own date / description consistency), plus every other link on that page;
 *  - cards that open a venue site (Pacha ICONS, Bohemia, The Penthouse…): name and date.
 */
const STOP = ['five', 'palm', 'jumeirah', 'luxe', 'jbr', 'village', 'dubai'];
const SKIP_LINK = /instagram|facebook|tiktok|youtube|linkedin|spotify|whatsapp|wa\.me|tripadvisor|twitter\.com|\bx\.com|pinterest|fourvenues\.com/i;

interface FestivePage {
  title: string;
  dateText: string;
  description: string;
  prices: number[];
  labelledPrices: { label: string; price: number }[];
  links: string[];
}

function parseFestivePage(html: string, url: string): FestivePage {
  const markup = stripHidden(html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ''));
  const block = (cls: string, tag = 'div') =>
    new RegExp(`<${tag}[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(markup)?.[1] ?? '';
  const links = new Set<string>();
  for (const m of markup.matchAll(/<a\b[^>]*?href="([^"]+)"/gi)) {
    const h = m[1].replace(/&amp;/g, '&').split('#')[0].trim();
    if (!h || /^(tel:|mailto:|javascript:)/i.test(h) || SKIP_LINK.test(h)) continue;
    try {
      const abs = new URL(h, url).toString();
      if (/^https?:\/\//.test(abs)) links.add(abs);
    } catch {
      /* ignore */
    }
  }
  return {
    title: clean(/<h\d[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/h\d>/i.exec(block('title-block'))?.[1] ?? ''),
    dateText: clean(block('date-block')),
    description: clean(block('description')),
    // Adult prices only — cards show the adult "from" price, not the children's menu.
    prices: [...block('price-details-list', 'ul').matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
      .map((li) => clean(li[1]))
      .filter((t) => !/\b(child|children|kid|kids|teen|aged\s*\d)/i.test(t))
      .map((t) => Number(/aed\s*([\d,]+)/i.exec(t)?.[1]?.replace(/,/g, '') ?? 0))
      .filter((n) => n > 0),
    // Children's / early-bird prices, to say so when a card shows one as its "from" price.
    labelledPrices: [...block('price-details-list', 'ul').matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
      .map((li) => clean(li[1]))
      .filter((t) => /\b(child|children|kid|kids|teen|aged\s*\d|early\s*bird)/i.test(t))
      .map((t) => ({ label: /early\s*bird/i.test(t) ? 'early-bird' : 'children’s', price: Number(/aed\s*([\d,]+)/i.exec(t)?.[1]?.replace(/,/g, '') ?? 0) }))
      .filter((x) => x.price > 0),
    links: [...links],
  };
}

const own = (u: string) => u.startsWith(SITE);


/** Adds failed checks to each festive event and returns the links it checked. */
export async function auditFestivePages(events: Record<string, EventRecord>): Promise<Record<string, LinkResult>> {
  const links: Record<string, LinkResult> = {};
  const list = Object.values(events).filter((e) => e.onHomepage);
  const urls = [...new Set(list.flatMap((e) => [e.url, e.titleUrl]).filter((u) => /^https?:\/\//.test(u) && !/fourvenues\.com/.test(u)))];
  const fetched = new Map<string, Fetched>();
  await pool(urls, async (u) => fetched.set(u, await fetchPage(u)));
  for (const [u, f] of fetched) links[u] = toLink(u, f);

  for (const e of list) {
    const problems: Problem[] = [...(e.problems ?? [])];
    const cardName = e.venue && !e.title.toLowerCase().includes(e.venue.toLowerCase()) ? `${e.venue} ${e.title}` : e.title;
    const cardPrice = Number(/([\d,]+)/.exec(e.price)?.[1]?.replace(/,/g, '') ?? NaN);
    const [cardWeekday, cardDay] = e.date.split(' ');

    // 1. Its own festive event page
    const pageUrl = own(e.url) ? e.url : own(e.titleUrl) ? e.titleUrl : '';
    const page = pageUrl ? fetched.get(pageUrl) : undefined;
    if (page && page.status === 200) {
      const p = parseFestivePage(page.body, page.finalUrl);
      const mentions = findDateMentions(p.dateText);
      const pageIso = mentions[mentions.length - 1]?.iso;

      if (p.title && nameMatch(cardName, p.title, STOP) < 0.5) {
        problems.push({ id: 'page-name', severity: 'critical', title: 'Event page shows a different event', message: `Homepage card “${cardName}” → event page “${p.title}”.`, url: pageUrl });
      } else if (p.title && !sameWording(cardName, p.title, [e.venue])) {
        // Same event, but the wording differs ("New Year’s at Goose Island" vs "New Year’s Eve at Goose Island").
        problems.push({ id: 'page-title-wording', severity: 'warning', title: 'Card title differs from the event page', message: `Homepage card “${e.title}” — event page “${p.title}”.`, url: pageUrl });
      }
      // Card date badge ("THURS 31") vs the page's date ("31st December, 8PM")
      if (cardDay && /^\d{1,2}$/.test(cardDay) && mentions.length) {
        const month = new Date(`${pageIso}T12:00:00Z`).toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' });
        const shown = `${cardWeekday} ${Number(cardDay)} ${month}`;
        const inRange = mentions.some((m) => Number(m.iso.slice(8, 10)) === Number(cardDay));
        if (!inRange) {
          problems.push({
            id: 'card-date',
            severity: 'critical',
            title: 'Homepage card shows a different date',
            message: `Card says “${e.date}”, but the event page says “${p.dateText}”.`,
            url: pageUrl,
          });
        } else {
          problems.push(...shownDateProblem('homepage card', shown, mentions.find((m) => Number(m.iso.slice(8, 10)) === Number(cardDay))?.iso, 'card'));
        }
      }
      // The page's own date line and description
      problems.push(...weekdayProblems(p.dateText, pageIso ? new Date(`${pageIso}T12:00:00Z`) : undefined).map((x) => ({ ...x, id: `page-date:${x.id}`, title: 'Wrong weekday on the event page' })));
      problems.push(...descriptionProblems(p.description, mentions.length === 1 ? pageIso : undefined, { required: true }));
      // Price: card "From AED 1500" should be the page's lowest price
      if (!Number.isNaN(cardPrice) && p.prices.length && Math.min(...p.prices) !== cardPrice) {
        problems.push({
          id: 'price',
          severity: 'warning',
          title: 'Card price differs from the event page',
          message: `Card says ${e.price}, but the lowest price on the event page is AED ${Math.min(...p.prices).toLocaleString('en-US')}.${
            (() => {
              const l = p.labelledPrices.find((x) => x.price === cardPrice && x.label === 'children’s');
              return l ? ` AED ${cardPrice.toLocaleString('en-US')} is the ${l.label} price.` : '';
            })()
          }`,
          url: pageUrl,
        });
      }
      // Card description should be taken from the page's description
      if (e.description && p.description) {
        // Word for word: the card's text should be the page's description (or a shortened excerpt of it).
        if (!sameCopy(e.description, p.description)) {
          problems.push({
            id: 'card-description',
            severity: 'warning',
            title: 'Card description doesn’t match the event page',
            message: `Card: “${e.description.slice(0, 110)}” — page: “${p.description.slice(0, 110)}”.`,
            url: pageUrl,
          });
        }
      }
      e.otherLinks = p.links.filter((u) => u !== pageUrl && u !== e.url && u !== e.titleUrl);
      e.details = {
        name: cardName,
        iso: pageIso,
        time: startTime(p.dateText),
        prices: [...(Number.isNaN(cardPrice) ? [] : [cardPrice]), ...p.prices],
        description: p.description || e.description,
        ...pageMeta(page.body),
        pageUrl: page.finalUrl,
        bookUrl: fetched.get(e.url)?.finalUrl ?? e.url,
      };
    }

    // 1b. SevenRooms booking pages behind the card or its event page: their copy should be for this date.
    {
      const iso = e.details?.iso;
      const bookingUrls = [...new Set([e.url, e.titleUrl, ...(e.otherLinks ?? [])].filter((u) => /sevenrooms\.com\/experiences\/|sevn\.ly/i.test(u ?? '')))];
      for (const u of bookingUrls) {
        const f = fetched.get(u) ?? (await fetchPage(u));
        if (f.status === 200 && /sevenrooms\.com\/experiences\//i.test(f.finalUrl)) problems.push(...bookingCopyProblems(f.body, iso, 'BOOK NOW', f.finalUrl, { time: e.details?.time }));
      }
    }

    // 2. Cards that open a venue site: same event, same date
    for (const u of [e.titleUrl, e.url]) {
      if (!u || own(u)) continue;
      const f = fetched.get(u);
      if (!f || f.status !== 200) continue;
      const { name, alt } = destinationName(f);
      if (name && Math.max(nameMatch(cardName, name, STOP), nameMatch(cardName, alt, STOP), nameMatch(e.title, name, STOP)) < 0.5) {
        problems.push({ id: `dest-name:${u}`, severity: 'critical', title: 'Card opens a different event', message: `Card “${cardName}” → “${name}” (${new URL(f.finalUrl).hostname}).`, url: f.finalUrl });
      } else if (name && !sameWording(cardName, name, [e.venue]) && !sameWording(cardName, alt, [e.venue])) {
        problems.push({ id: `dest-wording:${u}`, severity: 'warning', title: 'Card name differs from the page it opens', message: `Card “${cardName}” — ${new URL(f.finalUrl).hostname}: “${name}”.`, url: f.finalUrl });
      }
      const destIso = isoFromSlug(u.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? '');
      if (destIso && cardDay && Number(destIso.slice(8, 10)) !== Number(cardDay)) {
        problems.push({ id: `dest-date:${u}`, severity: 'critical', title: 'Card opens a different date', message: `Card says “${e.date}”, but ${new URL(f.finalUrl).hostname} is for ${destIso}.`, url: f.finalUrl });
      }
      break;
    }
    // Cards that open another site: the card itself is what festive says about the event.
    if (!e.details) {
      const dest = fetched.get(e.titleUrl) ?? fetched.get(e.url);
      const destIso = isoFromSlug((dest?.finalUrl ?? e.titleUrl).replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? '');
      e.details = {
        name: cardName,
        iso: destIso,
        prices: Number.isNaN(cardPrice) ? [] : [cardPrice],
        description: e.description,
        pageUrl: dest?.finalUrl ?? e.titleUrl,
        bookUrl: fetched.get(e.url)?.finalUrl ?? e.url,
      };
    }
    e.problems = problems.filter((x, i) => problems.findIndex((y) => y.id === x.id) === i);
  }

  // 3. Every other link on the festive event pages (menus, descriptions, footers), checked once each
  const other = new Set<string>();
  for (const e of list) for (const u of e.otherLinks ?? []) if (!links[u]) other.add(u);
  Object.assign(links, await checkLinks([...other]));
  // Re-check festive pages that the firewall answered with 403/429, the gentle way.
  const blocked = Object.values(links).filter((l) => l.status === 'blocked' || isBad(l.status)).map((l) => l.url).filter((u) => fetched.has(u));
  if (blocked.length) Object.assign(links, await checkLinks(blocked));
  return links;
}
