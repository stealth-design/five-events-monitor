import { bookingCopyProblems } from './bookingcopy';
import { descriptionProblems, findDateMentions, weekdayProblems } from './dates';
import { pageMeta, startTime } from './details';
import { checkLinks } from './links';
import { clean, decode } from './scrape';
import { sameWording, wordingIn } from './wording';
import type { EventRecord, LinkResult, Problem } from './types';
import { display, fetchPage, nameMatch, pool, stripHidden, toLink, type Fetched } from './venue';

/**
 * Restaurant / club sites (Webflow, WordPress, Wix) whose events are plain pages booked through SevenRooms —
 * no ticket feed. For every event page on the events listing it checks:
 *  - the page itself: loads, name, date line ("31st December, 8PM"), weekdays in the text and in the
 *    SEO / social-share description, and the description;
 *  - the event's own BOOK NOW (sevn.ly → SevenRooms experience): same event, same date, this venue's SevenRooms;
 *  - every other link on the page.
 * Generic "book a table" links (the venue's SevenRooms reservations) are link-checked only.
 */
export interface PagesVenue {
  /** Events listing (or the homepage, where that's where events are listed) */
  listing: string;
  /** Which links on the listing are event pages */
  isEvent: (url: URL) => boolean;
  /** Words too generic to tell events apart at this venue (its own name…) */
  stopWords: string[];
  /** This venue's SevenRooms venue ids (sevenrooms.com/experiences/<id>/…) */
  sevenrooms: string[];
  /** Page-title endings / beginnings that are just the site's name */
  titleNoise?: RegExp[];
  /** Listing cards are images with no text to read the name from (BLING's homepage) */
  imageCards?: boolean;
}

const path = (u: URL) => u.pathname.replace(/\/+$/, '');
const notIn = (...paths: string[]) => (u: URL) => !paths.includes(path(u)) && path(u) !== '';

export const PAGE_VENUES = {
  paradiso: {
    listing: 'https://www.paradisodubai.com/events',
    isEvent: (u) => /^\/events\/[^/]+$/.test(path(u)),
    stopWords: ['paradiso'],
    sevenrooms: ['paradisodubai'],
    titleNoise: [/\s*\|\s*paradiso\s*$/i],
  },
  teteatete: {
    listing: 'https://www.teteatetedxb.com/events',
    isEvent: (u) => /^\/events\/[^/]+$/.test(path(u)),
    stopWords: ['tete', 'a'],
    sevenrooms: ['teteatete'],
    titleNoise: [/\s*\|\s*t[êe]te-?[àa]-?t[êe]te.*$/i],
  },
  gooseislandjvc: {
    listing: 'https://www.gooseislanddubai.com/fivejumeirahvillage',
    isEvent: (u) => /^\/fivejumeirahvillage\/events\/[^/]+$/.test(path(u)),
    stopWords: ['goose', 'island', 'tap', 'house'],
    sevenrooms: ['gooseislandtaphouse'],
    titleNoise: [/\s*\|\s*goose island.*$/i],
  },
  gooseislandluxe: {
    listing: 'https://www.gooseislanddubai.com/fiveluxe',
    isEvent: (u) => /^\/fiveluxe\/events-five-luxe\/[^/]+$/.test(path(u)),
    stopWords: ['goose', 'island', 'tap', 'house', 'jbr'],
    sevenrooms: ['gooseislandjbr'],
    titleNoise: [/\s*\|\s*goose island.*$/i],
  },
  soulstreet: {
    listing: 'https://soul.st/dubai/events/',
    isEvent: (u) => /^\/dubai\/events\/[^/]+$/.test(path(u)),
    stopWords: ['soul', 'st', 'street'],
    sevenrooms: ['soulstreet'],
    titleNoise: [/\s*-\s*soul street dubai\s*$/i],
  },
  bling: {
    listing: 'https://blingdxb.com/',
    // Events are listed on the homepage; every other one-level page there is the site's own.
    isEvent: (u) => /^\/[^/]+$/.test(path(u)) && notIn('/about', '/contact-us', '/blog', '/bling', '/events', '/privacy-policy', '/cookie-policy', '/terms-and-conditions')(u),
    stopWords: ['bling', 'nightclub'],
    sevenrooms: ['bling'],
    imageCards: true,
  },
  maidenshanghai: {
    listing: 'https://maiden-shanghai.com/dubai/events/',
    isEvent: (u) => /^\/dubai\/events\/[^/]+$/.test(path(u)),
    stopWords: ['maiden', 'shanghai'],
    sevenrooms: ['maidenshanghai'],
    titleNoise: [/^\s*maiden shanghai dubai\s*[–-]\s*/i],
  },
  mansion: {
    listing: 'https://www.mansiondxb.com/events',
    isEvent: (u) => /^\/[^/]+$/.test(path(u)) && notIn('/about', '/events', '/menu', '/gallery', '/contact')(u),
    stopWords: ['mansion'],
    sevenrooms: ['mansionnightclub'],
    titleNoise: [/\s*(at the mansion)?\s*\|\s*five jumeirah village\s*$/i],
  },
  ronin: {
    listing: 'https://www.ronindubai.com/events',
    isEvent: (u) => /^\/events-at-ronin\/[^/]+$/.test(path(u)),
    stopWords: ['ronin'],
    sevenrooms: ['ronin'],
  },
} satisfies Record<string, PagesVenue>;

export type PagesVenueId = keyof typeof PAGE_VENUES;
export const isPagesVenue = (id: string): id is PagesVenueId => id in PAGE_VENUES;

/** Button-only card links ("Learn more") say nothing about the event's name. */
const CTA = /^(learn more|read more|find out more|more( info)?|view( event| more| details)?|discover( more)?|(event )?details|explore|book( now| a table)?|reserve|see more|›|»|→)\W*$/i;
const SKIP_LINK = /instagram|facebook|tiktok|youtube|linkedin|spotify|whatsapp|wa\.me|tripadvisor|twitter\.com|\bx\.com|pinterest|google\.com\/maps|goo\.gl|g\.co\/|behance|qodeinteractive/i;
const visible = (html: string, hidden: string[] = []) => stripHidden(html.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ''), hidden);

/**
 * Classes the site's own stylesheet hides on every screen size (e.g. Paradiso's ".marquee-css{display:none}"
 * banner). Webflow's built-in "w-…" classes are left out: those are opened by the site's scripts (menus, dropdowns).
 */
async function cssHiddenClasses(html: string, base: string): Promise<string[]> {
  const sheets = [...html.matchAll(/<link\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((t) => /rel="stylesheet"/i.test(t))
    .map((t) => decode(/href="([^"]+)"/i.exec(t)?.[1] ?? ''))
    .filter((h) => /\.css(\?|$)/i.test(h) && !/fonts\.googleapis|cdn\.jsdelivr|unpkg/i.test(h))
    .slice(0, 4);
  const hidden = new Set<string>();
  const shown = new Set<string>();
  for (const href of sheets) {
    let css = '';
    try {
      css = (await fetchPage(new URL(href, base).toString(), 'text/css')).body;
    } catch {
      continue;
    }
    // Walk the rules, noting whether each is inside an @media block.
    let depth = 0;
    let mediaDepth = -1;
    let start = 0;
    for (let i = 0; i < css.length; i++) {
      const ch = css[i];
      if (ch === '{') {
        const head = css.slice(start, i).trim();
        if (head.startsWith('@')) {
          if (/^@media/i.test(head) && mediaDepth < 0) mediaDepth = depth;
          depth++;
          start = i + 1;
          continue;
        }
        const end = css.indexOf('}', i);
        if (end < 0) break;
        const body = css.slice(i + 1, end);
        const display = /(?:^|;)\s*display\s*:\s*([a-z-]+)/i.exec(body)?.[1]?.toLowerCase();
        if (display) {
          for (const sel of head.split(',')) {
            const cls = /^\.([A-Za-z0-9_-]+)$/.exec(sel.trim())?.[1];
            if (!cls || cls.startsWith('w-')) continue;
            if (display === 'none' && mediaDepth < 0) hidden.add(cls);
            if (display !== 'none') shown.add(cls);
          }
        }
        i = end;
        start = end + 1;
      } else if (ch === '}') {
        depth--;
        if (depth === mediaDepth) mediaDepth = -1;
        start = i + 1;
      }
    }
  }
  return [...hidden].filter((c) => !shown.has(c));
}

/**
 * Wix pages a signed-out visitor can't open (members-only or password pages): Wix lists every page's address
 * with its id, and the ids anyone can open in "publicPageIds". The server sends such a page with its title but
 * no content, and visitors get a sign-up box instead, so it isn't a public event even when the page code links to it.
 */
function wixPrivatePaths(html: string): Set<string> {
  const out = new Set<string>();
  const list = /"publicPageIds":(\[[^\]]*\])/.exec(html)?.[1];
  if (!list) return out;
  let pub: Set<string>;
  try {
    pub = new Set(JSON.parse(list) as string[]);
  } catch {
    return out;
  }
  for (const m of html.matchAll(/"pageId":"([^"]+)","title":"(?:[^"\\]|\\.)*","pageUriSEO":"([^"]+)"/g)) {
    if (!pub.has(m[1])) out.add(`/${m[2]}`);
  }
  return out;
}

function anchors(html: string, base: string, hidden: string[] = []): { label: string; url: string }[] {
  const out: { label: string; url: string }[] = [];
  for (const m of visible(html, hidden).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = decode(/href="([^"]*)"/i.exec(m[1])?.[1] ?? '').split('#')[0].trim();
    if (!href || /^(tel:|mailto:|javascript:|sms:)/i.test(href)) continue;
    try {
      const url = new URL(href, base).toString();
      if (/^https?:\/\//.test(url)) out.push({ label: clean(m[2]).replace(/\s+/g, ' ').slice(0, 60), url });
    } catch {
      /* ignore */
    }
  }
  return out;
}

/** A date mentioned at the end of a heading ("TOYROOM NEW YEAR'S EVE 31ST DECEMBER") isn't part of the name. */
function stripTrailingDate(name: string): string {
  const m = findDateMentions(name);
  const last = m[m.length - 1];
  return last && name.trimEnd().toLowerCase().endsWith(last.said.toLowerCase()) ? name.slice(0, name.toLowerCase().lastIndexOf(last.said.toLowerCase())).trim() : name;
}

/** SevenRooms experience behind a booking link: name, venue id, and a date if its name has one. */
function sevenRoomsExperience(f: Fetched) {
  const venue = /sevenrooms\.com\/experiences\/([^/]+)\//i.exec(f.finalUrl)?.[1]?.toLowerCase();
  const title = clean(/<title>([\s\S]*?)<\/title>/i.exec(f.body)?.[1] ?? '');
  const fromUrl = (/\/experiences\/[^/]+\/([^/?#]+)/.exec(f.finalUrl)?.[1] ?? '').replace(/-\d+$/, '').replace(/-/g, ' ');
  const name = title.includes('|') ? title.replace(/^[^|]*\|\s*/, '') : '';
  return { venue, name, fromUrl, iso: findDateMentions(name)[0]?.iso };
}

export async function collectPages(v: PagesVenue): Promise<{ events: Record<string, EventRecord>; links: Record<string, LinkResult> }> {
  const listing = await fetchPage(v.listing);
  if (listing.status !== 200) throw new Error(`${v.listing} returned HTTP ${listing.status}`);
  const host = new URL(listing.finalUrl).hostname;
  // Elements the stylesheet hides (never shown to visitors): not events, and their links aren't checked.
  const cssHidden = await cssHiddenClasses(listing.body, listing.finalUrl);
  const urls = [
    ...new Set(
      anchors(listing.body, listing.finalUrl, cssHidden)
        .map((a) => new URL(a.url))
        .filter((u) => u.hostname === host && v.isEvent(u))
        .map((u) => `${u.origin}${u.pathname}`),
    ),
  ];
  // Members-only pages (e.g. Mansion's old SONDELA, still in a menu the site keeps hidden): not public events,
  // and not checked as links either.
  const privatePaths = wixPrivatePaths(listing.body);
  const locked = urls.filter((u) => privatePaths.has(path(new URL(u))));
  urls.splice(0, urls.length, ...urls.filter((u) => !locked.includes(u)));
  if (!urls.length) throw new Error(`No events found on ${v.listing} — layout changed or request blocked`);

  const links: Record<string, LinkResult> = { [v.listing]: toLink(v.listing, listing) };
  // Text of the events page's cards, per event page (a card is the link, or the links, to that page).
  // Links to each event page on the events page: labelled ones (a card's title, a menu item) must carry the
  // event's name; image / "More" buttons are judged by the card text around them.
  const cards = new Map<string, { labelled: string[]; around: string[] }>();
  const listingMarkup = visible(listing.body, cssHidden);
  const textOf = (html: string) => clean(html.replace(/^[^<]*>/, '').replace(/<[^>]*$/, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  for (const m of listingMarkup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = decode(/href="([^"]*)"/i.exec(m[1])?.[1] ?? '').split('#')[0].trim();
    if (!href) continue;
    let u: URL;
    try {
      u = new URL(href, listing.finalUrl);
    } catch {
      continue;
    }
    const k = `${u.origin}${u.pathname}`;
    const c = cards.get(k) ?? { labelled: [], around: [] };
    const t = clean(m[2]).replace(/\s+/g, ' ').trim();
    if (t && !CTA.test(t)) c.labelled.push(t);
    else {
      const at = m.index ?? 0;
      const end = at + m[0].length;
      c.around.push(`${textOf(listingMarkup.slice(Math.max(0, at - 2500), at)).slice(-400)} ${textOf(listingMarkup.slice(end, end + 2500)).slice(0, 400)}`);
    }
    cards.set(k, c);
  }
  const pages = await pool(urls, async (url) => ({ url, res: await fetchPage(url) }));

  // Booking links (anything that isn't this site) on each page, fetched once each.
  const parsed = pages.map((p) => {
    const all = p.res.status === 200 ? anchors(p.res.body, p.res.finalUrl) : [];
    const shownLinks = p.res.status === 200 ? new Set(anchors(p.res.body, p.res.finalUrl, cssHidden).map((a) => a.url)) : new Set<string>();
    const bookings = all.filter((a) => /sevn\.ly|sevenrooms\.com|fourvenues|platinumlist|eventbrite/i.test(a.url));
    return { ...p, all, bookings, shownLinks };
  });
  const destinations = new Set(parsed.flatMap((p) => p.bookings.map((b) => b.url)));
  const fetched = new Map<string, Fetched>();
  await pool([...destinations], async (u) => fetched.set(u, await fetchPage(u)));
  for (const [u, f] of fetched) links[u] = toLink(u, f);

  // A booking link on most pages is the venue's general "book a table", not this event's booking.
  const seenOn = new Map<string, number>();
  for (const p of parsed) for (const u of new Set(p.bookings.map((b) => b.url))) seenOn.set(u, (seenOn.get(u) ?? 0) + 1);
  const siteWide = (u: string) => parsed.length >= 3 && (seenOn.get(u) ?? 0) >= parsed.length * 0.6;

  const events: Record<string, EventRecord> = {};
  const whatsapp = new Map<string, string>();
  for (const p of parsed) {
    const slug = path(new URL(p.url)).split('/').pop() || p.url;
    // A card whose page is gone is reported once, as "Event page not loading" (not also as a broken link).
    if (p.res.status !== 404 && p.res.status !== 410) links[p.url] = toLink(p.url, p.res);
    const problems: Problem[] = [];
    const html = p.res.body;
    const meta = pageMeta(html);
    const markup = visible(html);
    const text = clean(markup);

    // Name: the page heading, else its title (minus the site's name)
    const h1 = [...markup.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map((m) => clean(m[1])).find(Boolean) ?? '';
    const fromTitle = (v.titleNoise ?? []).reduce((s, r) => s.replace(r, ''), meta.ogTitle || meta.seoTitle).trim();
    const name = p.res.status === 200 ? stripTrailingDate(h1) || fromTitle || slug : slug.replace(/-/g, ' ');

    // Date line: the first date within a short stretch after the name (pages also show other events, calendars…)
    let iso: string | undefined;
    let dateLine = '';
    let period = '';
    const lower = text.toLowerCase();
    for (let i = lower.indexOf(name.toLowerCase()); i >= 0 && !iso; i = lower.indexOf(name.toLowerCase(), i + 1)) {
      const after = text.slice(i + name.length, i + name.length + 220);
      const m = findDateMentions(after)[0];
      if (m) {
        dateLine = after.slice(after.indexOf(m.said), after.indexOf(m.said) + m.said.length + 40);
        // "18th November – 30th December": runs over a period, not a one-off date
        const rest = after.slice(after.indexOf(m.said) + m.said.length);
        const until = /^\s*(?:[–—-]|to|until)\s*/i.exec(rest) ? findDateMentions(rest.slice(0, 40))[0] : undefined;
        if (until) {
          period = `${m.said} – ${until.said}`;
          break;
        }
        iso = m.iso;
      }
    }
    if (!iso && !period) iso = findDateMentions(h1)[0]?.iso;
    if (!dateLine) {
      const at = lower.indexOf(name.toLowerCase());
      dateLine = at >= 0 ? text.slice(at + name.length, at + name.length + 80) : '';
    }
    const ref = iso ? new Date(`${iso}T12:00:00Z`) : undefined;

    // Description: the page's own meta description, else the text after the date line
    const h1At = markup.search(/<h1\b/i);
    const paragraph =
      [...markup.slice(Math.max(0, h1At)).matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => clean(m[1])).find((t) => t.length >= 80) ?? '';
    const description = (meta.metaDescription || meta.ogDescription || paragraph).replace(/&nbsp;?/gi, ' ').replace(/\s+/g, ' ').trim();

    if (p.res.status !== 200) {
      problems.push({ id: 'page', severity: 'critical', title: 'Event page not loading', message: `The page returns ${p.res.status || 'no response'}.` });
    } else {
      problems.push(...weekdayProblems(text, ref).map((x) => ({ ...x, message: `${x.message} (in the page text)` })));
      const metaText = [meta.metaDescription, meta.ogDescription].filter(Boolean).join(' \n ');
      problems.push(
        ...weekdayProblems(metaText, ref).map((x) => ({
          ...x,
          id: `meta-${x.id}`,
          title: 'Wrong weekday in the SEO / social-preview description',
          message: `${x.message} This is the page’s meta / Open Graph description — what Google results and WhatsApp or social link previews show.`,
        })),
      );
      problems.push(...descriptionProblems(description, iso, { required: true }).filter((x) => !x.id.startsWith('weekday:')));
      // Dates and years in the SEO / share description too (what Google and link previews show).
      if (metaText.trim() && metaText !== description) {
        problems.push(
          ...descriptionProblems(metaText, iso)
            .filter((x) => x.id.startsWith('description-'))
            .map((x) => ({ ...x, id: `meta-${x.id}`, title: x.title.replace('Description', 'SEO / social-preview description') })),
        );
      }
    }
    // The WhatsApp button's ready-made message, checked against the other events once all pages are read.
    {
      const wa = /href="(https:\/\/(?:api\.whatsapp\.com|wa\.me)\/[^"]+)"/i.exec(markup)?.[1];
      let msg = '';
      try {
        msg = wa ? new URL(decode(wa)).searchParams.get('text') ?? '' : '';
      } catch {
        msg = '';
      }
      if (msg) whatsapp.set(slug, msg);
    }

    // The event's own booking (sevn.ly → SevenRooms experience)
    for (const b of p.bookings) {
      if (siteWide(b.url)) continue;
      const f = fetched.get(b.url);
      if (!f || f.status !== 200 || !/sevenrooms\.com\/experiences\//i.test(f.finalUrl)) continue;
      const x = sevenRoomsExperience(f);
      const label = b.label || 'Booking link';
      problems.push(...bookingCopyProblems(f.body, iso, label, f.finalUrl, { time: startTime(dateLine) }));
      if (x.venue && !v.sevenrooms.includes(x.venue)) {
        problems.push({
          id: `sevenrooms-venue:${b.url}`,
          severity: 'warning',
          title: `“${label}” books another venue`,
          message: `It opens a SevenRooms experience of “${x.venue}”, not ${v.sevenrooms.join(' / ')}: “${x.name || x.fromUrl}”.`,
          url: f.finalUrl,
        });
      }
      if (Math.max(nameMatch(name, x.name, v.stopWords), nameMatch(name, x.fromUrl, v.stopWords)) < 0.5 && !(x.iso && x.iso === iso)) {
        problems.push({
          id: `booking-name:${b.url}`,
          severity: 'warning',
          title: `“${label}” books a different experience`,
          message: `Page “${name}” → SevenRooms “${x.name || x.fromUrl}” (the experience guests see doesn’t name this event).`,
          url: f.finalUrl,
        });
      } else if (x.name && !sameWording(name, x.name, [], { partOf: true })) {
        problems.push({
          id: `booking-wording:${b.url}`,
          severity: 'warning',
          title: `“${label}” booking name differs from the event page`,
          message: `Page “${name}” — SevenRooms “${x.name}”.`,
          url: f.finalUrl,
        });
      }
      if (x.iso && iso && x.iso !== iso) {
        problems.push({
          id: `booking-date:${b.url}`,
          severity: 'critical',
          title: `“${label}” books a different date`,
          message: `The page is for ${display(iso)}, but the SevenRooms experience is “${x.name}”.`,
          url: f.finalUrl,
        });
      }
    }

    // The events page's card for this event should carry the same name, word for word.
    const card = cards.get(p.url);
    if (p.res.status === 200 && card) {
      const wrong = [...new Set(card.labelled.filter((t) => t.length > 2 && !wordingIn(name, t)))];
      if (wrong.length) {
        problems.push({
          id: 'listing-wording',
          severity: 'warning',
          title: 'A link on the events page names it differently',
          message: `${wrong.map((t) => `“${t.slice(0, 140)}”`).join(', ')} — but the page it opens is “${name}”.`,
        });
      } else if (!v.imageCards && !card.labelled.length && card.around.length && !card.around.some((t) => wordingIn(name, t))) {
        problems.push({
          id: 'listing-wording',
          severity: 'warning',
          title: 'Events page card name differs from the event page',
          message: `Events page card: “${card.around[0].slice(0, 160)}” — page “${name}”.`,
        });
      }
    }

    const own = p.bookings.find((b) => !siteWide(b.url));
    const window = text.slice(Math.max(0, lower.indexOf(name.toLowerCase())), Math.max(0, lower.indexOf(name.toLowerCase())) + 1500);
    const prices = [...window.matchAll(/AED\s*([\d,]{2,})/gi)].map((m) => Number(m[1].replace(/,/g, ''))).filter((n) => n > 0);
    events[slug] = {
      key: slug,
      title: name,
      venue: '',
      categories: [],
      hotel: '',
      date: display(iso),
      price: '',
      description: '',
      url: p.url,
      titleUrl: p.url,
      pageUrl: p.url,
      onHomepage: true,
      inApi: true,
      rolling: !iso || undefined,
      ...(period ? { description: period } : {}),
      bookings: [...new Set(p.bookings.map((b) => b.label).filter(Boolean))],
      checkout: own ? (() => {
        const f = fetched.get(own.url);
        const x = f && /sevenrooms\.com\/experiences\//i.test(f.finalUrl) ? sevenRoomsExperience(f) : undefined;
        return x ? `SevenRooms · ${x.venue} · ${x.name || x.fromUrl}` : own.url;
      })() : '',
      otherLinks: [...p.shownLinks].filter((u) => u !== p.url && !SKIP_LINK.test(u) && !destinations.has(u) && !locked.includes(u)),
      problems: problems.filter((x, i) => problems.findIndex((y) => y.id === x.id) === i),
      details: {
        name,
        iso,
        time: startTime(dateLine),
        prices,
        description,
        ...meta,
        pageUrl: p.res.finalUrl || p.url,
        bookUrl: own ? fetched.get(own.url)?.finalUrl ?? own.url : undefined,
      },
    };
  }

  // A WhatsApp message that asks about another of the venue's events (e.g. every page asking about the Saturday brunch).
  const names = Object.values(events).map((e) => ({ key: e.key, name: e.title })).filter((x) => x.name.length >= 8);
  for (const [slug, msg] of whatsapp) {
    const e = events[slug];
    if (!e || wordingIn(e.title, msg)) continue;
    const other = names.find((x) => x.key !== slug && wordingIn(x.name, msg));
    if (!other) continue;
    e.problems = [
      ...(e.problems ?? []),
      {
        id: 'whatsapp-other-event',
        severity: 'warning',
        title: 'WhatsApp message asks about another event',
        message: `The WhatsApp button opens with “${msg.slice(0, 160)}” — that’s about “${other.name}”, not “${e.title}”.`,
      },
    ];
  }

  // Every other link on the event pages and the listing (menus, footers…), checked once each.
  const other = new Set<string>();
  for (const e of Object.values(events)) for (const u of e.otherLinks ?? []) if (!links[u]) other.add(u);
  for (const a of anchors(listing.body, listing.finalUrl, cssHidden)) if (!links[a.url] && !SKIP_LINK.test(a.url) && !urls.includes(a.url) && !locked.includes(a.url)) other.add(a.url);
  Object.assign(links, await checkLinks([...other]));
  return { events, links };
}
