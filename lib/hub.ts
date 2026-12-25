import { bookingCopyProblems } from './bookingcopy';
import { BROWSER_HEADERS } from './config';
import { startTime } from './details';
import { descriptionProblems, hasEnded, weekdayProblems } from './dates';
import { clean, decode } from './scrape';
import { sameWording } from './wording';
import type { EventRecord, LinkResult, Problem } from './types';
import { display, fetchPage, isoFromSlug, nameMatch, pool, toLink, tokens, type Fetched } from './venue';

/**
 * Hub pages (FIVE Palm Jumeirah "Experience FIVE"): a list of event cards that send people elsewhere —
 * venue event pages (Bohemia, The Penthouse, Playa Pacha, Maiden Shanghai…), SevenRooms bookings or the
 * hotel's own offer pages. For each card it checks that:
 *  - BOOK NOW (and the title link) open a page for the same event — by name, and by date when the
 *    destination has one;
 *  - the title link and BOOK NOW go to the same place;
 *  - every destination loads;
 *  - the WhatsApp message asks about this event;
 *  - the card isn't still listed after its date.
 * Only public pages are read — no logins, no private APIs.
 */
export interface HubConfig {
  /**
   * The grid's "SHOW MORE" loads further cards from the site's own AJAX endpoint (as a visitor's browser
   * does when they click it). Without this only the first batch would be checked.
   */
  showMore?: { action: string; pageSize: number };
  url: string;
  /** Generic words that don't identify an event on this page */
  stopWords: string[];
  /** Destinations whose name differs from the card on purpose (confirmed with the team) */
  intended: { card: RegExp; destination: RegExp }[];
  /** WhatsApp messages that differ from the card on purpose (confirmed with the team) */
  intendedWhatsApp?: { card: RegExp; message: RegExp }[];
}

export const HUBS = {
  fivepalm: {
    url: 'https://palmjumeirah.fivehotelsandresorts.com/experience-five/',
    stopWords: ['five', 'palm', 'jumeirah', 'dubai', 'the', 'at'],
    intended: [],
    showMore: { action: 'event_listing_filter', pageSize: 6 },
    // Confirmed intended (Dec 2026): Fashion Ladies Night's WhatsApp asks about the Club Hits & Premium Sips Ladies Night.
    intendedWhatsApp: [{ card: /fashion\s+ladies\s+night/i, message: /club\s+hits/i }],
  },
  fiveluxe: {
    url: 'https://luxejbr.fivehotelsandresorts.com/experience-five/',
    stopWords: ['five', 'luxe', 'jbr', 'dubai', 'the', 'at'],
    intended: [],
    showMore: { action: 'event_listing_filter', pageSize: 6 },
  },
  fivejvc: {
    url: 'https://jumeirahvillage.fivehotelsandresorts.com/experience-five/',
    stopWords: ['five', 'jumeirah', 'village', 'jvc', 'dubai', 'the', 'at'],
    intended: [],
    showMore: { action: 'event_listing_filter', pageSize: 6 },
  },
} satisfies Record<string, HubConfig>;

export const HUB_IDS = ['fivepalm', 'fiveluxe', 'fivejvc'] as const;
export const isHub = (id: string): id is (typeof HUB_IDS)[number] => (HUB_IDS as readonly string[]).includes(id);

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const NAME_OK = 0.5;

interface Card {
  /** Has a phone button */
  phone: boolean;
  /** Card description (grid cards) */
  description: string;
  /** All visible text of the card (date, title, description) */
  text: string;
  title: string;
  dateText: string;
  titleUrl: string;
  bookUrl: string;
  bookLabel: string;
  whatsapp: string;
}

/** "19th December, 10PM" → "2026-12-19" (festive season: Nov/Dec this season, Jan–Jun next year) */
function isoFromText(text: string, now = new Date()): string | undefined {
  // Last date mentioned = when it's over ("18th November – 30th December" → 30 Dec).
  const all = [...text.matchAll(/(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+(\d{4}))?/gi)];
  const m = all[all.length - 1];
  if (!m) return undefined;
  const month = MONTHS.indexOf(m[2].toLowerCase());
  const startYear = now.getUTCMonth() <= 5 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  const year = m[3] ? Number(m[3]) : month <= 5 ? startYear + 1 : startYear;
  return `${year}-${String(month + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** "HOUSE RULES | BUTCH | The Penthouse" → "HOUSE RULES | BUTCH" (drop the trailing venue part) */
const core = (title: string) => {
  const parts = title.split(/\s*\|\s*/);
  return parts.length > 2 ? parts.slice(0, -1).join(' | ') : parts.length === 2 && parts[0].split(' ').length > 1 ? parts[0] : title;
};
const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
const noHash = (u: string) => u.replace(/#.*$/, '');

function parseCards(html: string): Card[] {
  const markup = html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
  // Full pages: only the main content. SHOW MORE responses are just the cards.
  const main = markup.includes('<main')
    ? markup.slice(markup.indexOf('<main'), markup.indexOf('</main>') > 0 ? markup.indexOf('</main>') : undefined)
    : markup;
  const cards: Card[] = [];
  const starts = [...main.matchAll(/<div class="card[ "]/g)].map((m) => m.index ?? 0);
  starts.forEach((start, i) => {
    const block = main.slice(start, starts[i + 1] ?? main.length);
    const t = /class="[^"]*\btitle\b[^"]*"[^>]*>\s*(?:<a\b[^>]*href="([^"]*)"[^>]*>)?([\s\S]*?)<\//.exec(block);
    if (!t) return;
    const title = clean(t[2]);
    if (!title) return;
    const header = /<time[^>]*>([\s\S]*?)<\/time>/.exec(block)?.[1] ?? /class="date"[^>]*>([\s\S]*?)<\/div>/.exec(block)?.[1] ?? '';
    const book = /<a\b[^>]*href="([^"]*)"[^>]*class="[^"]*\bcta\b[^"]*"[^>]*>([\s\S]*?)<\/a>|<a\b[^>]*class="[^"]*\bcta\b[^"]*"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    const wa = /href="(https:\/\/api\.whatsapp\.com\/[^"]+)"/.exec(block)?.[1] ?? '';
    let whatsapp = '';
    try {
      whatsapp = wa ? new URL(decode(wa)).searchParams.get('text') ?? '' : '';
    } catch {
      whatsapp = '';
    }
    cards.push({
      title,
      dateText: clean(header),
      description: clean(/class="description"[^>]*>([\s\S]*?)<\/div>/.exec(block)?.[1] ?? ''),
      phone: /href="tel:/.test(block),
      text: clean(block.replace(/<a\b[^>]*api\.whatsapp[^>]*>[\s\S]*?<\/a>/g, '')),
      titleUrl: decode(t[1] ?? ''),
      bookUrl: decode(book?.[1] ?? book?.[3] ?? ''),
      bookLabel: clean(book?.[2] ?? book?.[4] ?? 'BOOK NOW') || 'BOOK NOW',
      whatsapp,
    });
  });
  return cards;
}

/** What a destination page says it is: page heading, else title (SevenRooms: title + experience name in the URL). */
export function destinationName(f: Fetched): { name: string; alt: string } {
  const h1 = clean(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(f.body)?.[1] ?? '');
  const title = clean(/<title>([\s\S]*?)<\/title>/.exec(f.body)?.[1] ?? '');
  const fromUrl = (/\/experiences\/[^/]+\/([^/?#]+)/.exec(f.finalUrl)?.[1] ?? '').replace(/-\d+$/, '').replace(/-/g, ' ');
  if (/sevenrooms\.com/.test(f.finalUrl)) return { name: title.replace(/^[^|]*\|\s*/, '') || fromUrl, alt: fromUrl };
  return { name: h1 || title, alt: title };
}

export async function collectHub(h: HubConfig): Promise<{ events: Record<string, EventRecord>; links: Record<string, LinkResult> }> {
  // Two copies: what visitors get (the site's page cache can serve an old copy for a while after edits) and a
  // fresh one (cache-buster). Cards come from both, and any difference is flagged on the card.
  const [page, visitorPage] = await Promise.all([
    fetchPage(`${h.url}${h.url.includes('?') ? '&' : '?'}nc=${Date.now()}`),
    fetchPage(h.url),
  ]);
  if (page.status !== 200) throw new Error(`${h.url} returned HTTP ${page.status}`);
  const cards = parseCards(page.body);
  const visitorCards = visitorPage.status === 200 ? parseCards(visitorPage.body) : [];
  const staleOnly = new Set<string>(); // still shown to visitors, already gone from the fresh page
  const notYetShown = new Set<string>(); // on the fresh page, not yet shown to visitors
  if (visitorCards.length) {
    const fresh = new Set(cards.map((c) => slugify(c.title)));
    const seen = new Set(visitorCards.map((c) => slugify(c.title)));
    for (const c of visitorCards) {
      if (!fresh.has(slugify(c.title))) {
        staleOnly.add(slugify(c.title));
        cards.push(c);
      }
    }
    for (const k of fresh) if (!seen.has(k)) notYetShown.add(k);
  }
  // Every further batch behind "SHOW MORE", requested exactly as the button does.
  if (h.showMore) {
    const nonce = /"nonce":"([a-z0-9]+)"/i.exec(page.body)?.[1];
    const ajaxUrl = (/"ajax_url":"([^"]+)"/.exec(page.body)?.[1] ?? '').replace(/\\\//g, '/');
    if (nonce && ajaxUrl) {
      for (let paged = 1; paged <= 40; paged++) {
        try {
          const r = await fetch(ajaxUrl, {
            method: 'POST',
            headers: {
              ...BROWSER_HEADERS,
              Accept: 'application/json',
              'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
              'X-Requested-With': 'XMLHttpRequest',
              Referer: h.url,
            },
            body: new URLSearchParams({ action: h.showMore.action, paged: String(paged), pageSize: String(h.showMore.pageSize), nonce }),
            cache: 'no-store',
            signal: AbortSignal.timeout(25_000),
          });
          if (!r.ok) break;
          const j = (await r.json()) as { data?: { html?: string; has_more_pages?: boolean } };
          cards.push(...parseCards(j.data?.html ?? ''));
          if (!j.data?.has_more_pages) break;
        } catch {
          break;
        }
      }
    }
  }
  if (!cards.length) throw new Error(`No event cards found on ${h.url} — layout changed or request blocked`);

  const links: Record<string, LinkResult> = { [h.url]: toLink(h.url, page) };
  const destinations = [...new Set(cards.flatMap((c) => [c.titleUrl, c.bookUrl]).filter((u) => /^https?:\/\//.test(u) && !/fourvenues\.com/.test(u)).map(noHash))];
  const fetched = new Map<string, Fetched>();
  await pool(destinations, async (u) => fetched.set(u, await fetchPage(u)));
  for (const [u, f] of fetched) links[u] = toLink(u, f);

  const stop = h.stopWords;
  const now = new Date();
  const events: Record<string, EventRecord> = {};

  // The same event can be on the page twice: the slider at the top (no description) and the grid below
  // (with one). Keep one card per event, with the description wherever it was, so it gets checked.
  const byKey = new Map<string, Card>();
  for (const c of cards) {
    const k = slugify(c.title);
    const had = byKey.get(k);
    if (!had) byKey.set(k, c);
    else if (!had.description && c.description) byKey.set(k, { ...had, description: c.description, text: `${had.text} ${c.description}` });
  }

  for (const c of byKey.values()) {
    const key = slugify(c.title);
    const problems: Problem[] = [];
    const want = core(c.title);
    {
      const iso = isoFromText(c.dateText, now);
      // Single-date cards: a date written in the description should be that date.
      if (iso && !/[–-]|throughout|every|daily|until/i.test(c.dateText)) problems.push(...descriptionProblems(c.description, iso).filter((p) => p.id !== 'no-description' && !p.id.startsWith('weekday:')));
    }
    problems.push(...weekdayProblems(c.text, isoFromText(c.dateText, now) ? new Date(`${isoFromText(c.dateText, now)}T12:00:00Z`) : undefined));
    const cardIso = isoFromText(c.dateText, now);
    const book = fetched.get(noHash(c.bookUrl));
    const titleDest = fetched.get(noHash(c.titleUrl));
    const intended = (name: string) => h.intended.some((r) => r.card.test(c.title) && r.destination.test(name));

    // 1. BOOK NOW opens the same event (by name; by date when the destination's address has one)
    for (const [label, url, f] of [
      [c.bookLabel, c.bookUrl, book],
      ['Title link', c.titleUrl, titleDest],
    ] as const) {
      if (!f || f.status !== 200) continue;
      if (label === 'Title link' && noHash(c.titleUrl) === noHash(c.bookUrl)) continue;
      const { name, alt } = destinationName(f);
      // SevenRooms experiences named only by dates ("Available from 18 November to 30 December") say nothing about the event.
      const generic =
        ![...tokens(name, [...stop, 'available', 'from', 'to', 'until', 'throughout', 'daily', 'every'])].filter((t) => !/^\d+(am|pm)?$/.test(t)).length ||
        /^(events?|home|menu|offers|what'?s on)$/i.test(name.trim()) ||
        (/\bevents?\s*$/i.test(name.trim()) && name.trim().split(/\s+/).length <= 4); // "Soul Street Events"
      const score = Math.max(nameMatch(want, name, stop), nameMatch(want, alt, stop), nameMatch(c.title, name, stop));
      if (name && !generic && score < NAME_OK && !intended(name) && !intended(alt)) {
        problems.push({
          id: `dest-name:${label}`,
          severity: 'critical',
          title: `${label === 'Title link' ? 'Title link' : `“${label}”`} opens a different event`,
          message: `Card “${c.title}” → page “${name}”.`,
          url: f.finalUrl,
        });
      } else if (
        // Booking pages only (SevenRooms, Fourvenues, VIP): venue pages are compared in Across sites, and
        // generic pages (a spa, a gym) have no event name to compare.
        /sevenrooms\.com|fourvenues\.com|\/\/vip\./i.test(f.finalUrl) &&
        name && !generic && !intended(name) && !intended(alt) && !sameWording(c.title, name, [], { partOf: true })
      ) {
        problems.push({
          id: `dest-wording:${label}`,
          severity: 'warning',
          title: `Card name differs from the page ${label === 'Title link' ? 'its title' : `“${label}”`} opens`,
          message: `Card “${c.title}” — page “${name}”.`,
          url: f.finalUrl,
        });
      }
      const destIso = isoFromSlug(noHash(url).replace(/\/+$/, '').split('/').pop() ?? '');
      if (cardIso && destIso && destIso !== cardIso) {
        problems.push({
          id: `dest-date:${label}`,
          severity: 'critical',
          title: `${label === 'Title link' ? 'Title link' : `“${label}”`} opens a different date`,
          message: `Card says ${display(cardIso)}, but the page it opens is for ${display(destIso)}.`,
          url: f.finalUrl,
        });
      }
    }

    // 2. Title link and BOOK NOW go to the same place
    const ownSite = (u: string) => new URL(u).hostname === new URL(h.url).hostname;
    const isBookingPlatform = (u: string) => /sevenrooms\.com|sevn\.ly|fourvenues\.com/i.test(u);
    const detailsPlusBooking =
      !!book && !!titleDest && isBookingPlatform(book.finalUrl) && !isBookingPlatform(titleDest.finalUrl) && !problems.some((p) => p.id.startsWith('dest-name:'));
    if (book && titleDest && book.status === 200 && titleDest.status === 200 && !ownSite(titleDest.finalUrl) && !detailsPlusBooking) {
      const a = noHash(book.finalUrl).replace(/[?].*$/, '').replace(/\/+$/, '');
      const b = noHash(titleDest.finalUrl).replace(/[?].*$/, '').replace(/\/+$/, '');
      if (a !== b) {
        problems.push({
          id: 'title-vs-book',
          severity: 'warning',
          title: 'Title and BOOK NOW lead to different pages',
          message: `Title → ${titleDest.finalUrl.replace(/^https?:\/\//, '')} · BOOK NOW → ${book.finalUrl.replace(/^https?:\/\//, '')}.`,
          url: book.finalUrl,
        });
      }
    }
    // 3. SevenRooms bookings: the SevenRooms venue (sevenrooms.com/experiences/<venue>/…) should be the card's venue.
    const cardVenue = c.title.split(/\s*\|\s*/).slice(1).pop() ?? '';
    const venueWords = [...tokens(c.title, ['the'])].filter((w) => w.length >= 3);
    for (const [label, f] of [
      [c.bookLabel, book],
      ['Title link', titleDest],
    ] as const) {
      const sv = /sevenrooms\.com\/experiences\/([^/]+)\//i.exec(f?.finalUrl ?? '')?.[1]?.toLowerCase();
      if (!sv || !venueWords.length || !c.title.includes('|') || /group|five/.test(sv)) continue;
      if (!venueWords.some((w) => sv.includes(w))) {
        problems.push({
          id: `sevenrooms-venue:${label}`,
          severity: 'warning',
          title: `${label === 'Title link' ? 'Title link' : `“${label}”`} books at another venue`,
          message: `Card is for ${cardVenue}, but the SevenRooms booking is under the “${sv}” venue.`,
          url: f!.finalUrl,
        });
      }
    }
    // 3b. The booking page's own copy (SevenRooms date line and description) should be for this date.
    if (book?.status === 200 && /sevenrooms\.com\/experiences\//i.test(book.finalUrl)) {
      problems.push(...bookingCopyProblems(book.body, cardIso, c.bookLabel, book.finalUrl, { time: startTime(c.dateText) }));
    }
    if (!c.bookUrl && !c.whatsapp && !c.phone) problems.push({ id: 'no-book', severity: 'critical', title: 'No BOOK NOW link', message: 'The card has no booking link.' });

    // 3. WhatsApp message is about this event
    const subject = c.whatsapp.replace(/^[\s\S]*?\b(?:about|regarding)\s+/i, '');
    const generic = [...stop, 'hello', 'like', 'learn', 'more', 'details', 'get', 'id', 'would', 'event', 'events', 'starting', 'night', 'nights',
      'mondays', 'tuesdays', 'wednesdays', 'thursdays', 'fridays', 'saturdays', 'sundays', 'weekend', 'weekends', 'on', 'the', 's'];
    const subjectWords = [...tokens(subject, generic)];
    const cardWords = tokens(c.title.replace(/\bNYE\b/gi, "New Year's Eve"), generic);
    const cardJoined = [...cardWords].join('');
    let shared = 0;
    subjectWords.forEach((w, i) => {
      const pair = w + (subjectWords[i + 1] ?? '');
      const prevPair = (subjectWords[i - 1] ?? '') + w;
      if (cardWords.has(w) || (pair.length > w.length && cardJoined.includes(pair)) || cardJoined.includes(prevPair)) shared++;
    });
    const waIntended = (h as HubConfig).intendedWhatsApp?.some((r) => r.card.test(c.title) && r.message.test(c.whatsapp));
    if (c.whatsapp && subjectWords.length && shared / subjectWords.length < 0.6 && !waIntended) {
      problems.push({
        id: 'whatsapp',
        severity: 'warning',
        title: 'WhatsApp message is about something else',
        message: `Card “${c.title}” → WhatsApp message: “${c.whatsapp}”.`,
      });
    }

    const rec: EventRecord = {
      key,
      title: c.title,
      venue: '',
      categories: [],
      hotel: '',
      date: cardIso ? display(cardIso) : c.dateText,
      price: '',
      description: c.dateText,
      url: c.bookUrl || c.titleUrl || h.url,
      titleUrl: c.titleUrl || c.bookUrl || h.url,
      onHomepage: true,
      inApi: true,
      checkout: book ? `${destinationName(book).name || book.finalUrl} · ${new URL(book.finalUrl).hostname.replace(/^www\./, '')}` : '',
      bookings: [c.bookLabel, ...(c.whatsapp ? ['WhatsApp'] : [])],
      details: {
        name: c.title,
        iso: cardIso,
        time: startTime(c.dateText),
        description: c.description,
        pageUrl: titleDest?.finalUrl ?? (c.titleUrl || undefined),
        bookUrl: book?.finalUrl ?? (c.bookUrl || undefined),
      },
      problems,
    };

    // 5. The page cache shows visitors something else than the site now has
    if (staleOnly.has(key)) {
      problems.push({
        id: 'stale-cache',
        severity: 'warning',
        title: 'Removed, but visitors still see it',
        message: `This card is no longer on the page in WordPress, but the cached copy visitors get still shows it. Clear the site’s page cache.`,
      });
    } else if (notYetShown.has(key) && visitorCards.length) {
      problems.push({
        id: 'stale-cache-new',
        severity: 'warning',
        title: 'Not shown to visitors yet',
        message: `This card is on the page in WordPress, but the cached copy visitors get doesn’t show it yet. Clear the site’s page cache.`,
      });
    }

    // 4. Still listed after its date
    if (cardIso && hasEnded({ date: display(cardIso), description: '' }, now)) {
      problems.push({
        id: 'past-event',
        severity: 'warning',
        title: 'Past event still listed',
        message: `The card’s date (${display(cardIso)}) has passed, but it’s still on the page.`,
      });
    }
    events[key] = rec;
  }
  return { events, links };
}

