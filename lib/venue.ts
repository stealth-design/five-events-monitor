import { BROWSER_HEADERS } from './config';
import { descriptionProblems, findDateMentions, hasEnded, shownDateProblem, weekdayProblems } from './dates';
import { checkLinks } from './links';
import { within } from './timeout';
import { pageMeta, startTime } from './details';
import { clean, decode } from './scrape';
import { sameWording, wordingIn } from './wording';
import type { EventRecord, LinkResult, LinkStatus, Problem } from './types';

/**
 * Venue sites (The Penthouse, Bohemia — same Webflow setup). For every event page it checks that
 * each booking button lands on the same event:
 *  - BUY NOW / BOOK TICKETS: the page's hidden `event-id` is looked up in the venue's own ticket feed
 *    (the public data the page itself loads to build its checkout) → name + date must match the page.
 *  - BOOK VIP ZONE: the VIP booking page is opened; it must show the same event + date.
 *  - SevenRooms buttons (sevn.ly): opened; the experience must match the event.
 * Uses only pages and data the venue site serves to every visitor — no logins, no private APIs.
 */
export interface VenueConfig {
  site: string;
  listingPath: string;
  /** Where event pages live, if not under the listing (Pacha ICONS: /events lists /dubai/events/…) */
  eventPath?: string;
  feed: string;
  vipHost: string;
  /** Words too generic to tell events apart at this venue (e.g. its own name) */
  stopWords: string[];
  /** Booking destinations whose name differs from the event on purpose (confirmed with the team) */
  intendedBookings: { page: RegExp; booking: RegExp }[];
}

export const VENUES = {
  penthouse: {
    site: 'https://www.thepenthouse.co',
    listingPath: '/dubai/events',
    feed: 'https://penthouseweb.fivepachaworkers.com/',
    vipHost: 'vip.thepenthouse.co',
    stopWords: ['penthouse'],
    // Ladies Nights are booked through the Ahlan Dubai partnership experience.
    intendedBookings: [{ page: /ladies\s*night/i, booking: /ahlan\s*dubai/i }],
  },
  bohemia: {
    site: 'https://www.bohemiadubai.com',
    listingPath: '/events',
    feed: 'https://bohemiaweb.fivepachaworkers.com/',
    vipHost: 'vip.bohemiadubai.com',
    stopWords: ['bohemia', 'beach', 'presents'],
    // Confirmed intended (30 Nov 2026):
    intendedBookings: [
      // Christmas Special is booked through the SevenRooms experience named after the day.
      { page: /christmas/i, booking: /25\s*dec/i },
      // Sunday Brunch is booked through the "Bohemia Chill" experience.
      { page: /sunday\s*brunch/i, booking: /bohemia\s*chill/i },
      // Pilates & Brunch sessions are SevenRooms experiences named by date, e.g. "14 Jan, 11 AM – 5 PM".
      { page: /pilates/i, booking: /^\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i },
    ],
  },
  playapacha: {
    site: 'https://playapachadubai.com',
    listingPath: '/events',
    feed: 'https://playapachaweb.fivepachaworkers.com/',
    vipHost: 'vip.playapachadubai.com',
    // Pacha ICONS nights are listed here too; their pages use the ICONS feed and vip.pachaicons.com.
    stopWords: ['playa', 'pacha', 'icons', 'pool'],
    intendedBookings: [],
  },
  pachaicons: {
    site: 'https://www.pachaicons.com',
    listingPath: '/events',
    eventPath: '/dubai/events',
    feed: 'https://iconsdubaiweb.fivepachaworkers.com/',
    vipHost: 'vip.pachaicons.com',
    // The master source for Pacha ICONS nights (also listed on Playa Pacha and FIVE LUXE).
    stopWords: ['playa', 'pacha', 'icons', 'luxe', 'jbr'],
    intendedBookings: [],
  },
} satisfies Record<string, VenueConfig>;

const CONCURRENCY = 3;
const DELAY_MS = 350;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface FeedEvent {
  event_id: string;
  name: string;
  /** Shown on the event page (filled in by the page's script) */
  description?: string;
  slug: string;
  date?: string;
  iframe?: { tag_url?: string };
  prices?: { general_access?: number | null; vip_experiences?: number | null; tickets?: { _id?: string }[] };
}

export interface Fetched {
  status: number;
  finalUrl: string;
  body: string;
}

export async function fetchPage(url: string, accept = 'text/html'): Promise<Fetched> {
  return within(
    30_000,
    async (signal) => {
      try {
        const r = await fetch(url, { headers: { ...BROWSER_HEADERS, Accept: accept }, redirect: 'follow', cache: 'no-store', signal });
        return { status: r.status, finalUrl: r.url || url, body: await r.text() };
      } catch {
        return { status: 0, finalUrl: url, body: '' };
      }
    },
    () => ({ status: 0, finalUrl: url, body: '' }),
    url,
  );
}

const linkStatus = (code: number): LinkStatus =>
  code >= 200 && code < 400 ? 'ok' : code === 404 || code === 410 ? 'broken' : code === 403 || code === 429 ? 'blocked' : 'error';

export function toLink(url: string, f: Fetched): LinkResult {
  return { url, status: linkStatus(f.status), code: f.status, finalUrl: f.finalUrl !== url ? f.finalUrl : undefined, checkedAt: new Date().toISOString() };
}

// ---------- name / date matching ----------
const STOP = new Set(
  'the at every from night dubai dubais of and a in pm 1pm 7pm 10pm 8pm club s th st nd rd vip booking monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december'.split(' '),
);
export function tokens(s: string, extraStop: string[] = []): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[’']/g, '')
      .match(/[a-z0-9]+/g)
      ?.filter((t) => !STOP.has(t) && !extraStop.includes(t) && !/^\d+(st|nd|rd|th)?$/.test(t)) ?? [],
  );
}
/** Share of the shorter name's words found in the other (0–1). */
export function nameMatch(a: string, b: string, extraStop: string[] = []): number {
  const A = tokens(a, extraStop);
  const B = tokens(b, extraStop);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const t of A) if (B.has(t)) hit++;
  return hit / Math.min(A.size, B.size);
}
const NAME_OK = 0.5;

/** → "2026-12-02" */
function isoFromFeed(d?: string): string | undefined {
  const m = /(\d{1,2})\s+([A-Za-z]{3})\w*\s+(\d{4})/.exec(d ?? '');
  if (!m) return undefined;
  const mi = MONTHS.indexOf(m[2].toUpperCase());
  return mi < 0 ? undefined : `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
export function isoFromSlug(slug: string): string | undefined {
  const m = /(\d{2})(\d{2})(\d{4})$/.exec(slug);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  // Pacha ICONS puts the date first: "311226-pawsa-pacha-icons", "05022027-marco-carola-music-on"
  const p = /^(\d{2})(\d{2})(\d{4}|\d{2})-/.exec(slug);
  if (!p || Number(p[2]) < 1 || Number(p[2]) > 12) return undefined;
  return `${p[3].length === 2 ? `20${p[3]}` : p[3]}-${p[2]}-${p[1]}`;
}
/** A date written in a ticket event's name that isn't the event's date. */
function feedNameDateProblems(ev: FeedEvent, iso?: string): Problem[] {
  if (!iso) return [];
  const ref = new Date(`${iso}T12:00:00Z`);
  const said = findDateMentions(ev.name ?? '', ref);
  const out: Problem[] = weekdayProblems(ev.name ?? '', ref).map((x) => ({ ...x, id: `checkout-name-${x.id}`, title: 'Wrong weekday in the checkout name', message: `${x.message} (${checkoutRef(ev)})` }));
  if (said.length && !said.some((m) => m.iso === iso)) {
    out.push({
      id: 'checkout-name-date',
      severity: 'warning',
      title: 'Checkout name gives a different date',
      message: `The ticket event is called “${ev.name}”, but it’s on ${display(iso)} (${checkoutRef(ev)}).`,
    });
  }
  return out;
}

/** Copy checks for a ticket event in the feed: its description and the date in its name. */
function feedCopyProblems(ev: FeedEvent, iso?: string): Problem[] {
  return [
    ...descriptionProblems(clean(ev.description ?? ''), iso)
      .filter((x) => x.id !== 'no-description')
      .map((x) => ({ ...x, message: `${x.message} (in the Fourvenues event description — ${checkoutRef(ev)}, shown on the ticket checkout; fix it in Fourvenues)` })),
    ...feedNameDateProblems(ev, iso),
  ];
}

/** "2026-12-02" → "WED 02 DEC 2026" (the format dates.ts understands) */
export function display(iso?: string): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dow = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dow} ${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}
const fvCode = (e?: FeedEvent) => e?.iframe?.tag_url?.split('/').pop() ?? '';
/** How the checkout is identified: Fourvenues code (Penthouse) or just "Fourvenues checkout" (Bohemia builds it from the event slug). */
const checkoutRef = (e?: FeedEvent) => (fvCode(e) ? `Fourvenues ${fvCode(e)}` : 'Fourvenues checkout');

// ---------- page parsing ----------
interface Button {
  label: string;
  url: string;
}
/** Removes every element Webflow hides for this item (class "w-condition-invisible"), children included. */
export function stripHidden(html: string, extraClasses: string[] = []): string {
  let out = html;
  const extra = extraClasses.map((c) => `|${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).join('');
  const hiddenTag = new RegExp(`<([a-z][a-z0-9]*)\\b[^>]*class="(?:[^"]*\\s)?(?:w-condition-invisible|hide|hidden${extra})(?:\\s[^"]*)?"[^>]*>`, 'i');
  for (let guard = 0; guard < 500; guard++) {
    // Webflow's conditional visibility, plus plain "hide"/"hidden" classes (not "hide_desktop" / "hide_mobile",
    // which are hidden on one screen size only).
    const m = hiddenTag.exec(out);
    if (!m) break;
    const tag = m[1].toLowerCase();
    const start = m.index;
    let depth = 1;
    let end = start + m[0].length;
    if (!/^(img|input|br|hr|meta|link|source)$/.test(tag) && !m[0].endsWith('/>')) {
      const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
      re.lastIndex = end;
      let t: RegExpExecArray | null;
      while (depth > 0 && (t = re.exec(out))) {
        if (t[1]) depth--;
        else if (!t[0].endsWith('/>')) depth++;
        end = re.lastIndex;
      }
    }
    out = out.slice(0, start) + out.slice(end);
  }
  return out;
}

function ownButtons(html: string, pageUrl: string, site: string): Button[] {
  const out: Button[] = [];
  const seen = new Set<string>();
  // Scripts contain "<a" fragments of their own, and hidden blocks aren't shown to visitors — only look at visible markup.
  const markup = stripHidden(html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ''));
  for (const m of markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const attrs = m[1];
    const cls = /class="([^"]*)"/.exec(attrs)?.[1] ?? '';
    // "Other events" cards at the bottom use these classes; hidden elements carry w-condition-invisible.
    if (/event-link-2|button-white-2|w-condition-invisible/.test(cls)) continue;
    let label = clean(m[2]).replace(/\s*[êÊ]\s*/g, ' ').replace(/\s+/g, ' ').trim();
    // Desktop + mobile copies of the same text: "BOOK VIP ZONE FROM BOOK VIP ZONE FROM" → once.
    const half = /^(.+?)\s+\1$/.exec(label);
    if (half) label = half[1];
    if (!/book|buy|ticket|reserv|access|guest\s*list|rsvp|table/i.test(label)) continue;
    let href = decode(/href="([^"]*)"/.exec(attrs)?.[1] ?? '');
    if (!href || href === '#' || href.startsWith('#')) href = `${pageUrl}#tickets`;
    else {
      try {
        href = new URL(href, pageUrl).toString(); // relative to the page actually loaded (after redirects)
      } catch {
        href = site + href;
      }
    }
    const k = `${label}|${href}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ label: label.slice(0, 60), url: href });
    }
  }
  return out;
}

/** The listing card (Webflow CMS item) that links to this event page. */
function listingCard(listingHtml: string, slug: string): string {
  const i = listingHtml.indexOf(`/${slug}"`);
  if (i < 0) return '';
  const start = Math.max(listingHtml.lastIndexOf('w-dyn-item', i), listingHtml.lastIndexOf('role="listitem"', i));
  if (start < 0) return '';
  const next = listingHtml.slice(i).search(/w-dyn-item|role="listitem"/);
  return listingHtml.slice(start, next < 0 ? undefined : i + next);
}

const SKIP_LINK = /instagram|facebook|tiktok|youtube|linkedin|spotify|whatsapp|wa\.me|tripadvisor|twitter\.com|\bx\.com|pinterest|fourvenues\.com|google\.com\/maps|goo\.gl/i;

/** Every checkable link in a page's visible markup, absolute and de-duplicated. */
function allLinks(html: string, base: string): string[] {
  const markup = stripHidden(html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ''));
  const out = new Set<string>();
  for (const m of markup.matchAll(/<a\b[^>]*?href="([^"]+)"/gi)) {
    let h = decode(m[1]).split('#')[0].trim();
    if (!h || /^(tel:|mailto:|javascript:|sms:)/i.test(h) || SKIP_LINK.test(h)) continue;
    try {
      h = new URL(h, base).toString();
    } catch {
      continue;
    }
    if (/^https?:\/\//.test(h)) out.add(h);
  }
  return [...out];
}

export async function pool<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
        await sleep(DELAY_MS);
      }
    }),
  );
  return out;
}

export async function collectVenue(v: VenueConfig): Promise<{ events: Record<string, EventRecord>; links: Record<string, LinkResult> }> {
  const LISTING = v.site + v.listingPath;
  const EVENTS = v.site + (v.eventPath ?? v.listingPath);
  const stop = v.stopWords;
  const [listing, feedRes] = await Promise.all([fetchPage(LISTING), fetchPage(v.feed, 'application/json')]);
  if (listing.status !== 200) throw new Error(`${LISTING} returned HTTP ${listing.status}`);
  const pathRe = new RegExp(`href="(?:${v.site.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})?${v.eventPath ?? v.listingPath}/([^"#?]+)"`, 'g');
  const slugs = [...new Set([...listing.body.matchAll(pathRe)].map((m) => m[1]))];
  if (!slugs.length) throw new Error(`No events found on ${LISTING} — layout changed or request blocked`);
  let feedList: FeedEvent[] = [];
  try {
    feedList = feedRes.status === 200 ? (JSON.parse(feedRes.body) as FeedEvent[]) : [];
  } catch {
    feedList = [];
  }
  if (feedRes.status !== 200) throw new Error(`Ticket feed unavailable (HTTP ${feedRes.status}) — can't verify checkouts`);
  const feeds = new Map<string, Map<string, FeedEvent>>([[v.feed, new Map(feedList.map((e) => [e.event_id, e]))]]);
  async function feedFor(url: string): Promise<Map<string, FeedEvent>> {
    if (!feeds.has(url)) {
      const r = await fetchPage(url, 'application/json');
      let list: FeedEvent[] = [];
      try {
        list = r.status === 200 ? (JSON.parse(r.body) as FeedEvent[]) : [];
      } catch {
        list = [];
      }
      feeds.set(url, new Map(list.map((e) => [e.event_id, e])));
    }
    return feeds.get(url)!;
  }
  const isVip = (u: string) => /^https?:\/\/vip\./i.test(u);

  const links: Record<string, LinkResult> = { [LISTING]: toLink(LISTING, listing) };
  const external = new Map<string, Fetched>(); // VIP / SevenRooms pages, fetched once each

  // 1. Event pages
  const pages = await pool(slugs, async (slug) => ({ slug, url: `${EVENTS}/${slug}`, res: await fetchPage(`${EVENTS}/${slug}`) }));

  // 2. Every booking destination (deduped)
  const destinations = new Set<string>();
  const parsed = pages.map((p) => {
    const html = p.res.body;
    // Links are relative to where the page really is — e.g. Pacha ICONS nights listed on Playa Pacha
    // 301-redirect to pachaicons.com, so "/artist/pawsa" there means pachaicons.com/artist/pawsa.
    const buttons = p.res.status === 200 ? ownButtons(html, p.res.finalUrl || p.url, v.site) : [];
    // Fourvenues links are verified from their address (its firewall answers automated requests with 403).
    for (const b of buttons) if (!b.url.startsWith(v.site) && !/fourvenues\.com/.test(b.url)) destinations.add(b.url);
    return { ...p, html, buttons };
  });
  await pool([...destinations], async (u) => external.set(u, await fetchPage(u)));

  // Buttons whose destination appears on most pages (e.g. a generic "Beach Day" booking or a promo for
  // another event) aren't this event's booking — they're link-checked but not name-matched.
  const seenOn = new Map<string, number>();
  for (const p of parsed) for (const u of new Set(p.buttons.map((b) => b.url.replace(/#.*$/, '')))) seenOn.set(u, (seenOn.get(u) ?? 0) + 1);
  const siteWide = (u: string) => parsed.length >= 4 && (seenOn.get(u.replace(/#.*$/, '')) ?? 0) >= parsed.length * 0.6;

  const events: Record<string, EventRecord> = {};
  const usedFeedIds = new Set<string>();
  /** Dates of pages that sell through this venue's own feed (for the "on sale with no page" range). */
  const ownFeedIsos: string[] = [];

  for (const p of parsed) {
    links[p.url] = toLink(p.url, p.res);
    const problems: Problem[] = [];
    const h1 = clean(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(p.html)?.[1] ?? '') || p.slug;
    const eventId = [...p.html.matchAll(/\sevent-id="([^"]+)"/g)].map((m) => m[1])[0] ?? '';
    const pageFeed = /ENDPOINT\s*=\s*"([^"]+)"/.exec(p.html)?.[1] ?? v.feed;
    const feed = await feedFor(pageFeed);
    const ev = eventId ? feed.get(eventId) : undefined;
    if (ev && pageFeed === v.feed) usedFeedIds.add(ev.event_id);
    // The date printed under the name ("WED, 13 JANUARY 2027") wins over the URL: slugs are sometimes
    // copied from an older event and keep last year's date.
    const slugIso = isoFromSlug(p.slug);
    const afterH1 = /<\/h1>([\s\S]{0,1500})/i.exec(stripHidden(p.html))?.[1] ?? '';
    const shownIso =
      isoFromFeed(clean(afterH1).slice(0, 200)) ?? findDateMentions(clean(afterH1).slice(0, 120)).find((m) => m.withYear)?.iso; // "January 14, 2027"
    const pageIso = shownIso ?? slugIso;
    if (slugIso && shownIso && slugIso !== shownIso) {
      problems.push({
        id: 'slug-date',
        severity: 'warning',
        title: 'Page URL has a different date',
        message: `The URL (“${p.slug}”) says ${display(slugIso)}, but the page shows ${display(shownIso)}.`,
      });
    }
    if (pageFeed === v.feed) {
      const iso = pageIso ?? isoFromFeed(ev?.date);
      if (iso) ownFeedIsos.push(iso);
    }
    const feedIso = isoFromFeed(ev?.date);
    // Wrong weekday anywhere in the visible text (e.g. "Thursday, 5 December" when 5 Dec is a Saturday).
    // Checks what visitors read: the page's own text, the description its script fills in from the ticket
    // feed, and the meta / social-share descriptions (Google results, WhatsApp previews).
    const visibleText = clean(stripHidden(p.html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '')));
    const metaText = [...p.html.matchAll(/<meta\b[^>]*(?:name|property)="(?:description|og:description|twitter:description)"[^>]*>/gi)]
      .map((m) => decode(/content="([^"]*)"/.exec(m[0])?.[1] ?? ''))
      .join(' \n ');
    const refIso = pageIso ?? feedIso;
    const ref = refIso ? new Date(`${refIso}T12:00:00Z`) : undefined;
    // Pages that redirect to another site (e.g. Pacha ICONS nights): say where the fix has to happen.
    const finalHost = (() => {
      try {
        return new URL(p.res.finalUrl).hostname.replace(/^www\./, '');
      } catch {
        return '';
      }
    })();
    const movedTo = finalHost && !v.site.includes(finalHost) ? `, on ${finalHost} — this page redirects there` : '';
    // Weekday mistakes anywhere visitors can read them.
    problems.push(...weekdayProblems(visibleText, ref).map((x) => ({ ...x, message: `${x.message} (in the page text)` })));
    problems.push(
      ...weekdayProblems(metaText, ref).map((x) => ({
        ...x,
        id: `meta-${x.id}`,
        title: 'Wrong weekday in the SEO / social-preview description',
        message: `${x.message} This is the page’s meta / Open Graph / Twitter description — what Google results and WhatsApp or social link previews show (Webflow: page settings → SEO and Open Graph)${movedTo}.`,
      })),
    );
    if (metaText.trim() && refIso) {
      problems.push(
        ...descriptionProblems(metaText, refIso)
          .filter((x) => x.id.startsWith('description-'))
          .map((x) => ({ ...x, id: `meta-${x.id}`, title: `${x.title.replace('Description', 'SEO / social-preview description')}`, message: `${x.message} (meta / Open Graph description${movedTo})` })),
      );
    }
    // The event's description: the one the page fills in from the ticket feed, else the page's own meta description.
    const metaTag = /<meta\b[^>]*\bname="description"[^>]*>/i.exec(p.html)?.[0] ?? '';
    const metaDescription = decode(/\bcontent="([^"]*)"/i.exec(metaTag)?.[1] ?? '');
    const richText = clean(/<div[^>]*class="[^"]*\bw-richtext\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(stripHidden(p.html))?.[1] ?? '');
    const fromFeed = !!clean(ev?.description ?? '');
    const description = clean(ev?.description ?? '') || richText || metaDescription;
    // Say where the text is: the Fourvenues event's description (shown on the checkout) or the page itself.
    const where = fromFeed
      ? ` (in the Fourvenues event description${ev ? ` — ${checkoutRef(ev)}` : ''}, shown on the ticket checkout; fix it in Fourvenues)`
      : ' (in the event description on the page)';
    problems.push(
      ...descriptionProblems(description, pageIso ?? feedIso, { required: p.res.status === 200 }).map((x) =>
        x.id === 'no-description' ? x : { ...x, message: `${x.message}${where}` },
      ),
    );
    // Listing card (events page) vs this page: same event name, same date and weekday.
    const card = clean(listingCard(listing.body, p.slug));
    if (card) {
      if (nameMatch(h1, card, stop) < NAME_OK) {
        problems.push({ id: 'listing-name', severity: 'critical', title: 'Listing card shows a different event', message: `Events page card: “${card.slice(0, 120)}” → page “${h1}”.` });
      } else if (!wordingIn(h1, card)) {
        problems.push({ id: 'listing-wording', severity: 'warning', title: 'Listing card name differs from the event page', message: `Events page card: “${card.slice(0, 120)}” — page “${h1}”.` });
      }
      problems.push(...shownDateProblem('listing card', card, refIso, 'listing'));
    }

    if (p.res.status !== 200) {
      problems.push({ id: 'page', severity: 'critical', title: 'Event page not loading', message: `The page returns ${p.res.status || 'no response'}.` });
    } else if (!eventId && p.buttons.some((b) => !b.url.startsWith(v.site))) {
      // Booked another way (e.g. SevenRooms tables for weekly days) — nothing to check out.
    } else if (!eventId) {
      problems.push({ id: 'no-event-id', severity: 'critical', title: 'No checkout linked', message: 'The page has no ticketing event ID, so BUY NOW and VIP booking can’t open a checkout.' });
    } else if (!ev) {
      problems.push({
        id: 'not-on-sale',
        severity: 'critical',
        title: 'Checkout event not on sale',
        message: `The page’s ticketing event (${eventId}) isn’t in the live ticket feed, so the ticket box is hidden and BUY NOW can’t check out. The event may have passed or the ID is wrong.`,
      });
    } else {
      // The checkout name often carries its own date ("HITTY | MASH-UP FRIDAYS 1st January …").
      problems.push(...feedNameDateProblems(ev, pageIso ?? feedIso));
      // Start time: the date line under the page's name vs the ticket event's time.
      {
        const pageTime = startTime(clean(afterH1).slice(0, 200));
        const feedTime = startTime(/\|\s*(.*)$/.exec(ev.date ?? '')?.[1] ?? '');
        // Tickets often open before the party (beach access from 10:00, party from 12PM): only a page time
        // earlier than the ticket's is a problem — guests would turn up before their ticket is valid.
        if (pageTime && feedTime && pageTime < feedTime && !(feedTime >= '18:00' && pageTime < '06:00')) {
          problems.push({
            id: 'checkout-time',
            severity: 'warning',
            title: 'Start time differs from the checkout',
            message: `The page says it starts at ${pageTime}, but the ticket event (${checkoutRef(ev)}) starts at ${feedTime}.`,
          });
        }
      }
      // "From AED …" in the page text vs the checkout's lowest ticket price.
      {
        const general = ev.prices?.general_access;
        // Only the event's own section (after its name), not site-wide blocks like "Beach access from AED 200".
        const said = /\bfrom\s*AED\s*([\d,]+)/i.exec(clean(afterH1))?.[1];
        const n = said ? Number(said.replace(/,/g, '')) : NaN;
        if (typeof general === 'number' && general > 0 && n > 0 && n !== general && n !== ev.prices?.vip_experiences) {
          problems.push({
            id: 'checkout-price',
            severity: 'warning',
            title: 'Price in the text differs from the checkout',
            message: `The page text says “from AED ${said}”, but tickets at the checkout (${checkoutRef(ev)}) start at AED ${general}.`,
          });
        }
      }
      if (pageIso && feedIso && pageIso !== feedIso) {
        problems.push({
          id: 'checkout-date',
          severity: 'critical',
          title: 'BUY NOW opens a different date',
          message: `Page is for ${display(pageIso)}, but its checkout sells “${ev.name}” on ${display(feedIso)} (${checkoutRef(ev)}).`,
        });
      }
      const score = nameMatch(h1, ev.name, stop);
      if (score < NAME_OK) {
        problems.push({
          id: 'checkout-name',
          severity: 'critical',
          title: 'BUY NOW opens a different event',
          message: `Page “${h1}” checks out “${ev.name}” (${display(feedIso)}, ${checkoutRef(ev)}).`,
        });
      } else if (!sameWording(h1, ev.name, [], { partOf: true })) {
        problems.push({
          id: 'checkout-wording',
          severity: 'warning',
          title: 'Checkout name differs from the event page',
          message: `Page “${h1}” — checkout “${ev.name}” (${checkoutRef(ev)}).`,
        });
      }
    }

    // Booking buttons
    for (const b of p.buttons) {
      if (siteWide(b.url)) {
        const res = external.get(b.url);
        if (res) links[b.url] = toLink(b.url, res);
        continue;
      }
      if (isVip(b.url)) {
        const xid = /external_id=([a-z0-9]+)/i.exec(b.url)?.[1] ?? '';
        const res = external.get(b.url);
        if (res) links[b.url] = toLink(b.url, res);
        // The VIP app sends a generic <title> first, then one with "<event> — <YYYY-MM-DD> | VIP Booking".
        const titles = [...(res?.body ?? '').matchAll(/<title>([\s\S]*?)<\/title>/g)].map((m) => clean(m[1]));
        const vipTitle = (titles.find((t) => /\d{4}-\d{2}-\d{2}\s*\|\s*VIP Booking/i.test(t)) ?? titles[titles.length - 1] ?? '').replace(
          /\s*\|\s*VIP Booking\s*$/i,
          '',
        );
        const [vipName, vipIso] = vipTitle.split(/\s+—\s+(?=\d{4}-\d{2}-\d{2}$)/);
        if (eventId && xid !== eventId) {
          problems.push({
            id: 'vip-event',
            severity: 'critical',
            title: 'BOOK VIP opens a different event',
            message: `The VIP button uses event ${xid}${feed.get(xid) ? ` (“${feed.get(xid)!.name}”)` : ''}, not this page’s event.`,
            url: b.url,
          });
        } else if (res && res.status === 200 && !vipIso) {
          problems.push({ id: 'vip-empty', severity: 'critical', title: 'BOOK VIP shows no event', message: 'The VIP booking page opens without an event to book.', url: b.url });
        } else if (vipIso && (pageIso ?? feedIso) && vipIso !== (pageIso ?? feedIso)) {
          problems.push({
            id: 'vip-date',
            severity: 'critical',
            title: 'BOOK VIP opens a different date',
            message: `VIP booking is for “${vipName}” on ${display(vipIso)}, but the page is for ${display(pageIso ?? feedIso)}.`,
            url: b.url,
          });
        } else if (vipName && nameMatch(h1, vipName, stop) < NAME_OK) {
          problems.push({ id: 'vip-name', severity: 'critical', title: 'BOOK VIP opens a different event', message: `Page “${h1}” → VIP booking “${vipName}”.`, url: b.url });
        } else if (vipName && !sameWording(h1, vipName, [], { partOf: true })) {
          problems.push({ id: 'vip-wording', severity: 'warning', title: 'VIP booking name differs from the event page', message: `Page “${h1}” — VIP booking “${vipName}”.`, url: b.url });
        }
      } else if (/sevn\.ly|sevenrooms\.com/.test(b.url)) {
        const res = external.get(b.url);
        if (res) links[b.url] = toLink(b.url, res);
        const title = clean(/<title>([\s\S]*?)<\/title>/.exec(res?.body ?? '')?.[1] ?? '').replace(/^[^|]*\|\s*/, '');
        // e.g. sevenrooms.com/experiences/Bohemiabeachclub/lost-at-bohemia-4542461482582016 → "lost at bohemia"
        const fromUrl = (/\/experiences\/[^/]+\/([^/?#]+)/.exec(res?.finalUrl ?? '')?.[1] ?? '').replace(/-\d+$/, '').replace(/-/g, ' ');
        const name = title || fromUrl;
        const intended = v.intendedBookings.some((r) => r.page.test(h1) && (r.booking.test(title) || r.booking.test(fromUrl)));
        const matches = Math.max(nameMatch(h1, title, stop), nameMatch(h1, fromUrl, stop)) >= NAME_OK;
        if (res?.status === 200 && name && !intended && !matches) {
          problems.push({
            id: `booking-name:${b.url}`,
            severity: 'warning',
            title: `“${b.label}” books a different experience`,
            message: `Page “${h1}” → SevenRooms “${fromUrl || title}”${title && fromUrl ? ` (${title})` : ''}.`,
            url: res.finalUrl,
          });
        } else if (res?.status === 200 && title && !intended && !sameWording(h1, title, [], { partOf: true })) {
          problems.push({
            id: `booking-wording:${b.url}`,
            severity: 'warning',
            title: `“${b.label}” booking name differs from the event page`,
            message: `Page “${h1}” — SevenRooms “${title}”.`,
            url: res.finalUrl,
          });
        }
      } else if (/fourvenues\.com\/.*\/events\//.test(b.url)) {
        // Direct Fourvenues links (e.g. COMPLIMENTARY ACCESS guest list): the address itself names the
        // event — …/events/sunsets-at-playa-pacha-04-12-2026-T0ZQ/guest-list/… → date + Fourvenues code.
        const res = external.get(b.url);
        if (res) links[b.url] = toLink(b.url, res);
        const m = /\/events\/([a-z0-9-]+?)-(\d{2})-(\d{2})-(\d{4})\d?-([A-Za-z0-9]{4})(?:[/?#]|$)/.exec(b.url);
        if (m) {
          const linkIso = `${m[4]}-${m[3]}-${m[2]}`;
          const expectIso = pageIso ?? feedIso;
          if (ev && fvCode(ev) && m[5] !== fvCode(ev)) {
            problems.push({
              id: `fv-link-event:${b.url}`,
              severity: 'critical',
              title: `“${b.label}” opens a different event`,
              message: `The link goes to Fourvenues event ${m[5]} (${display(linkIso)}), but this page’s checkout is ${fvCode(ev)} (${display(feedIso)}).`,
              url: b.url,
            });
          } else if (expectIso && linkIso !== expectIso) {
            problems.push({
              id: `fv-link-date:${b.url}`,
              severity: 'critical',
              title: `“${b.label}” opens a different date`,
              message: `The link is for ${display(linkIso)}, but the page is for ${display(expectIso)}.`,
              url: b.url,
            });
          }
        }
      } else if (!b.url.startsWith(v.site)) {
        const res = external.get(b.url);
        if (res) links[b.url] = toLink(b.url, res);
      }
    }

    const general = ev?.prices?.general_access;
    events[p.slug] = {
      key: p.slug,
      title: h1,
      venue: '',
      categories: [],
      hotel: '',
      date: display(pageIso ?? feedIso),
      price: typeof general === 'number' && general > 0 ? `From AED ${general}` : '',
      description: '',
      url: p.url,
      titleUrl: p.url,
      pageUrl: p.url,
      onHomepage: true,
      inApi: !!ev,
      rolling: !pageIso || undefined,
      checkout: ev ? `${ev.name} · ${display(feedIso)} · ${checkoutRef(ev)}` : '',
      bookings: [...new Set(p.buttons.map((b) => b.label))],
      otherLinks:
        p.res.status === 200
          ? allLinks(p.html, p.res.finalUrl || p.url).filter((u) => u !== p.url && u !== p.res.finalUrl && !p.buttons.some((b) => b.url === u))
          : [],
      problems: problems.filter((x, i) => problems.findIndex((y) => y.id === x.id) === i),
      details: {
        name: h1,
        iso: pageIso ?? feedIso,
        time: startTime(ev?.date ?? '') ?? startTime(h1),
        prices: [general, ev?.prices?.vip_experiences].filter((n): n is number => typeof n === 'number' && n > 0),
        description,
        ...pageMeta(p.html),
        pageUrl: p.res.finalUrl || p.url,
      },
    };
  }

  // 4. Every other link on the event pages and the events page (menus, descriptions, footers): checked once each.
  const other = new Set<string>();
  for (const e of Object.values(events)) for (const u of e.otherLinks ?? []) if (!links[u] && !external.has(u)) other.add(u);
  for (const u of allLinks(listing.body, LISTING)) if (!links[u] && !external.has(u) && !events[u.split('/').pop() ?? '']) other.add(u);
  Object.assign(links, await checkLinks([...other]));

  // Rolling pages: no date in the address, and their event is moved on each week (e.g. the Skyline
  // Night Brunch page always sells the current brunch). Later dates of the same event are expected
  // to be on sale without a page of their own.
  const rollingNames = parsed
    .filter((p) => !isoFromSlug(p.slug) && events[p.slug]?.inApi)
    .map((p) => events[p.slug].checkout?.split(' · ')[0] ?? '')
    .filter(Boolean);

  // 3. On sale in the ticket feed, but no page on the website (upcoming only). Only dates within the range
  // the events page already covers — later dates (e.g. next month, on sale early) just aren't published yet.
  const horizon = [...ownFeedIsos].sort().pop();
  // Ticket events no page uses (later dates, rolling events): their copy is still what buyers read.
  for (const ev of feedList) {
    if (usedFeedIds.has(ev.event_id)) continue;
    const iso = isoFromFeed(ev.date);
    const copy = feedCopyProblems(ev, iso);
    if (!copy.length) continue;
    const rec: EventRecord = {
      key: `ticket-copy-${fvCode(ev) || ev.event_id}`,
      title: ev.name,
      venue: '',
      categories: [],
      hotel: '',
      date: display(iso),
      price: '',
      description: '',
      url: ev.iframe?.tag_url ?? LISTING,
      titleUrl: ev.iframe?.tag_url ?? LISTING,
      onHomepage: false,
      inApi: true,
      transient: true,
      checkout: `${ev.name} · ${display(iso)} · ${checkoutRef(ev)}`,
      problems: copy,
    };
    if (!hasEnded(rec)) events[rec.key] = rec;
  }
  // The same night on sale twice (two ticket events with the same name and date).
  {
    const seenNight = new Map<string, FeedEvent>();
    for (const ev of feedList) {
      const iso = isoFromFeed(ev.date);
      if (!iso) continue;
      const k = `${iso}|${[...tokens(ev.name)].sort().join(' ')}`;
      const first = seenNight.get(k);
      if (!first) {
        seenNight.set(k, ev);
        continue;
      }
      const rec: EventRecord = {
        key: `duplicate-ticket-${fvCode(ev) || ev.event_id}`,
        title: ev.name,
        venue: '',
        categories: [],
        hotel: '',
        date: display(iso),
        price: '',
        description: '',
        url: ev.iframe?.tag_url ?? LISTING,
        titleUrl: ev.iframe?.tag_url ?? LISTING,
        onHomepage: false,
        inApi: true,
        transient: true,
        checkout: `${ev.name} · ${display(iso)} · ${checkoutRef(ev)}`,
        problems: [
          {
            id: 'duplicate-ticket',
            severity: 'warning',
            title: 'Same night on sale twice',
            message: `“${ev.name}” on ${display(iso)} is on sale as two ticket events: ${checkoutRef(first)} and ${checkoutRef(ev)}.`,
          },
        ],
      };
      if (!hasEnded(rec)) events[rec.key] = rec;
    }
  }
  for (const ev of feedList) {
    const evIso = isoFromFeed(ev.date);
    if (horizon && evIso && evIso > horizon) continue;
    if (usedFeedIds.has(ev.event_id)) continue;
    if (rollingNames.some((n) => nameMatch(n, ev.name, stop) >= 0.8)) continue;
    const iso = isoFromFeed(ev.date);
    const rec: EventRecord = {
      key: `on-sale-${fvCode(ev) || ev.event_id}`,
      title: ev.name,
      venue: '',
      categories: [],
      hotel: '',
      date: display(iso),
      price: '',
      description: '',
      url: LISTING,
      titleUrl: LISTING,
      onHomepage: false,
      inApi: true,
      transient: true,
      checkout: `${ev.name} · ${display(iso)} · ${checkoutRef(ev)}`,
      problems: [
        {
          id: 'no-page',
          severity: 'warning',
          title: 'On sale with no page',
          message: `Tickets for “${ev.name}” on ${display(iso)} are on sale (${checkoutRef(ev)}), but the website has no page for it.`,
        },
      ],
    };
    if (!hasEnded(rec)) events[rec.key] = rec;
  }

  return { events, links };
}
