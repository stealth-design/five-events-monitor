import { BROWSER_HEADERS } from './config';
import { hasEnded } from './dates';
import { clean, decode } from './scrape';
import type { EventRecord, LinkResult, LinkStatus, Problem } from './types';

/**
 * The Penthouse (thepenthouse.co, Webflow). For every event page it checks that
 * each booking button lands on the same event:
 *  - BUY NOW / BOOK TICKETS: the page's hidden `event-id` is looked up in the site's own
 *    ticket feed; the checkout (Fourvenues) is built from that feed entry → name + date must match.
 *  - BOOK VIP ZONE: vip.thepenthouse.co/?external_id=… is opened; its title must show the same event + date.
 *  - SevenRooms buttons (sevn.ly): opened; the experience name must match.
 * Uses only pages and data the Penthouse site itself serves to visitors.
 */
export const PENTHOUSE_SITE = 'https://www.thepenthouse.co';
const LISTING = `${PENTHOUSE_SITE}/dubai/events`;
const FEED = 'https://penthouseweb.fivepachaworkers.com/';
const CONCURRENCY = 3;
const DELAY_MS = 350;

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface FeedEvent {
  event_id: string;
  name: string;
  slug: string;
  date?: string;
  iframe?: { tag_url?: string };
  prices?: { general_access?: number | null; tickets?: { _id?: string }[] };
}

interface Fetched {
  status: number;
  finalUrl: string;
  body: string;
}

async function fetchPage(url: string, accept = 'text/html'): Promise<Fetched> {
  try {
    const r = await fetch(url, {
      headers: { ...BROWSER_HEADERS, Accept: accept },
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(25_000),
    });
    return { status: r.status, finalUrl: r.url || url, body: await r.text() };
  } catch {
    return { status: 0, finalUrl: url, body: '' };
  }
}

const linkStatus = (code: number): LinkStatus =>
  code >= 200 && code < 400 ? 'ok' : code === 404 || code === 410 ? 'broken' : code === 403 || code === 429 ? 'blocked' : 'error';

function toLink(url: string, f: Fetched): LinkResult {
  return { url, status: linkStatus(f.status), code: f.status, finalUrl: f.finalUrl !== url ? f.finalUrl : undefined, checkedAt: new Date().toISOString() };
}

// ---------- name / date matching ----------
const STOP = new Set(
  'the at every from night dubai dubais penthouse of and a in pm 10pm 8pm club s th st nd rd vip booking january february march april may june july august september october november december'.split(' '),
);
function tokens(s: string): Set<string> {
  return new Set(
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[’']/g, '')
      .match(/[a-z0-9]+/g)
      ?.filter((t) => !STOP.has(t) && !/^\d+$/.test(t)) ?? [],
  );
}
/** Share of the shorter name's words found in the other (0–1). */
export function nameMatch(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const t of A) if (B.has(t)) hit++;
  return hit / Math.min(A.size, B.size);
}
const NAME_OK = 0.5;

/**
 * Booking destinations whose name differs from the event on purpose (confirmed with the team).
 * page = event page title, booking = SevenRooms experience name.
 */
const INTENDED_BOOKINGS: { page: RegExp; booking: RegExp }[] = [
  // Ladies Nights are booked through the Ahlan Dubai partnership experience.
  { page: /ladies\s*night/i, booking: /ahlan\s*dubai/i },
];

/** → "2026-12-02" */
function isoFromFeed(d?: string): string | undefined {
  const m = /(\d{1,2})\s+([A-Za-z]{3})\w*\s+(\d{4})/.exec(d ?? '');
  if (!m) return undefined;
  const mi = MONTHS.indexOf(m[2].toUpperCase());
  return mi < 0 ? undefined : `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}
function isoFromSlug(slug: string): string | undefined {
  const m = /(\d{2})(\d{2})(\d{4})$/.exec(slug);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : undefined;
}
/** "2026-12-02" → "WED 02 DEC 2026" (the format dates.ts understands) */
function display(iso?: string): string {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const dow = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${dow} ${String(d).padStart(2, '0')} ${MONTHS[m - 1]} ${y}`;
}
const fvCode = (e?: FeedEvent) => e?.iframe?.tag_url?.split('/').pop() ?? '';

// ---------- page parsing ----------
interface Button {
  label: string;
  url: string;
}
function ownButtons(html: string, pageUrl: string): Button[] {
  const out: Button[] = [];
  const seen = new Set<string>();
  // Scripts contain "<a" fragments of their own — only look at real markup.
  const markup = html.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
  for (const m of markup.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)) {
    const attrs = m[1];
    const cls = /class="([^"]*)"/.exec(attrs)?.[1] ?? '';
    // "Other events" cards at the bottom use these classes; hidden elements carry w-condition-invisible.
    if (/event-link-2|button-white-2|w-condition-invisible/.test(cls)) continue;
    let label = clean(m[2]).replace(/\s*[êÊ]\s*$/, '').trim();
    // Desktop + mobile copies of the same text: "BOOK VIP ZONE FROM BOOK VIP ZONE FROM" → once.
    const half = /^(.+?)\s+\1$/.exec(label);
    if (half) label = half[1];
    if (!/book|buy|ticket|reserv/i.test(label)) continue;
    let href = decode(/href="([^"]*)"/.exec(attrs)?.[1] ?? '');
    if (href.startsWith('/')) href = PENTHOUSE_SITE + href;
    if (!href || href === '#' || href.startsWith('#')) href = `${pageUrl}#tickets`;
    const k = `${label}|${href}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push({ label: label.slice(0, 60), url: href });
    }
  }
  return out;
}

async function pool<T, R>(items: T[], fn: (t: T) => Promise<R>): Promise<R[]> {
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

export async function collectPenthouse(): Promise<{ events: Record<string, EventRecord>; links: Record<string, LinkResult> }> {
  const [listing, feedRes] = await Promise.all([fetchPage(LISTING), fetchPage(FEED, 'application/json')]);
  if (listing.status !== 200) throw new Error(`Penthouse events page returned HTTP ${listing.status}`);
  const slugs = [...new Set([...listing.body.matchAll(/href="\/dubai\/events\/([^"#?]+)"/g)].map((m) => m[1]))];
  if (!slugs.length) throw new Error('No events found on thepenthouse.co/dubai/events — layout changed or request blocked');
  let feedList: FeedEvent[] = [];
  try {
    feedList = feedRes.status === 200 ? (JSON.parse(feedRes.body) as FeedEvent[]) : [];
  } catch {
    feedList = [];
  }
  if (!feedList.length) throw new Error(`Penthouse ticket feed unavailable (HTTP ${feedRes.status}) — can't verify checkouts`);
  const feed = new Map(feedList.map((e) => [e.event_id, e]));

  const links: Record<string, LinkResult> = { [LISTING]: toLink(LISTING, listing) };
  const external = new Map<string, Fetched>(); // VIP / SevenRooms pages, fetched once each

  // 1. Event pages
  const pages = await pool(slugs, async (slug) => ({ slug, url: `${LISTING}/${slug}`, res: await fetchPage(`${LISTING}/${slug}`) }));

  // 2. Every booking destination (deduped)
  const destinations = new Set<string>();
  const parsed = pages.map((p) => {
    const html = p.res.body;
    const buttons = p.res.status === 200 ? ownButtons(html, p.url) : [];
    for (const b of buttons) if (!b.url.startsWith(PENTHOUSE_SITE)) destinations.add(b.url);
    return { ...p, html, buttons };
  });
  await pool([...destinations], async (u) => external.set(u, await fetchPage(u)));

  const events: Record<string, EventRecord> = {};
  const usedFeedIds = new Set<string>();

  for (const p of parsed) {
    links[p.url] = toLink(p.url, p.res);
    const problems: Problem[] = [];
    const h1 = clean(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(p.html)?.[1] ?? '') || p.slug;
    const eventId = /<body[^>]*\sevent-id="([^"]*)"/.exec(p.html)?.[1] ?? '';
    const ev = eventId ? feed.get(eventId) : undefined;
    if (ev) usedFeedIds.add(ev.event_id);
    const pageIso = isoFromSlug(p.slug);
    const feedIso = isoFromFeed(ev?.date);

    if (p.res.status !== 200) {
      problems.push({ id: 'page', severity: 'critical', title: 'Event page not loading', message: `The page returns ${p.res.status || 'no response'}.` });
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
      if (pageIso && feedIso && pageIso !== feedIso) {
        problems.push({
          id: 'checkout-date',
          severity: 'critical',
          title: 'BUY NOW opens a different date',
          message: `Page is for ${display(pageIso)}, but its checkout sells “${ev.name}” on ${display(feedIso)} (Fourvenues ${fvCode(ev)}).`,
        });
      }
      const score = nameMatch(h1, ev.name);
      if (score < NAME_OK) {
        problems.push({
          id: 'checkout-name',
          severity: 'critical',
          title: 'BUY NOW opens a different event',
          message: `Page “${h1}” checks out “${ev.name}” (${display(feedIso)}, Fourvenues ${fvCode(ev)}).`,
        });
      }
    }

    // Booking buttons
    for (const b of p.buttons) {
      if (b.url.includes('vip.thepenthouse.co')) {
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
        } else if (res && res.status === 200 && (!vipIso || /^The Penthouse VIP Booking$/i.test(vipName))) {
          problems.push({ id: 'vip-empty', severity: 'critical', title: 'BOOK VIP shows no event', message: 'The VIP booking page opens without an event to book.', url: b.url });
        } else if (vipIso && (pageIso ?? feedIso) && vipIso !== (pageIso ?? feedIso)) {
          problems.push({
            id: 'vip-date',
            severity: 'critical',
            title: 'BOOK VIP opens a different date',
            message: `VIP booking is for “${vipName}” on ${display(vipIso)}, but the page is for ${display(pageIso ?? feedIso)}.`,
            url: b.url,
          });
        } else if (vipName && nameMatch(h1, vipName) < NAME_OK) {
          problems.push({ id: 'vip-name', severity: 'critical', title: 'BOOK VIP opens a different event', message: `Page “${h1}” → VIP booking “${vipName}”.`, url: b.url });
        }
      } else if (/sevn\.ly|sevenrooms\.com/.test(b.url)) {
        const res = external.get(b.url);
        if (res) links[b.url] = toLink(b.url, res);
        const name = clean(/<title>([\s\S]*?)<\/title>/.exec(res?.body ?? '')?.[1] ?? '').replace(/^The Penthouse\s*\|\s*/i, '');
        const intended = INTENDED_BOOKINGS.some((r) => r.page.test(h1) && r.booking.test(name));
        if (res?.status === 200 && name && !intended && nameMatch(h1, name) < NAME_OK) {
          problems.push({
            id: `booking-name:${b.url}`,
            severity: 'warning',
            title: `“${b.label}” books a different experience`,
            message: `Page “${h1}” → SevenRooms “${name}”.`,
            url: res.finalUrl,
          });
        }
      } else if (!b.url.startsWith(PENTHOUSE_SITE)) {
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
      checkout: ev ? `${ev.name} · ${display(feedIso)} · Fourvenues ${fvCode(ev)}` : '',
      bookings: p.buttons.map((b) => b.label),
      problems,
    };
  }

  // Rolling pages: no date in the address, and their event is moved on each week (e.g. the Skyline
  // Night Brunch page always sells the current brunch). Later dates of the same event are expected
  // to be on sale without a page of their own.
  const rollingNames = parsed
    .filter((p) => !isoFromSlug(p.slug) && events[p.slug]?.inApi)
    .map((p) => events[p.slug].checkout?.split(' · ')[0] ?? '')
    .filter(Boolean);

  // 3. On sale in the ticket feed, but no page on the website (upcoming only)
  for (const ev of feedList) {
    if (usedFeedIds.has(ev.event_id)) continue;
    if (rollingNames.some((n) => nameMatch(n, ev.name) >= 0.8)) continue;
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
      checkout: `${ev.name} · ${display(iso)} · Fourvenues ${fvCode(ev)}`,
      problems: [
        {
          id: 'no-page',
          severity: 'warning',
          title: 'On sale with no page',
          message: `Tickets for “${ev.name}” on ${display(iso)} are on sale (Fourvenues ${fvCode(ev)}), but the website has no page for it.`,
        },
      ],
    };
    if (!hasEnded(rec)) events[rec.key] = rec;
  }

  return { events, links };
}
