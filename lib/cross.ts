import { SITE } from './config';
import { isHub } from './hub';
import { SITES } from './sites';
import { display } from './venue';
import { getJSON } from './store';
import { sameWording } from './wording';
import type { EventRecord, LinkResult, Problem, SiteDetails, SiteId, Snapshot } from './types';

/**
 * "Across sites": the same event promoted on several sites (festive, FIVE Palm, The Penthouse, Bohemia,
 * Playa Pacha / Pacha ICONS) must say the same thing everywhere — name, date, start time, price, copy,
 * SEO title / description. Works from each site's latest audit, so it makes no requests of its own.
 *
 * Events are matched (1) when one site links to another site's event page (after redirects), and
 * (2) for the hotel's own events, by name + venue + date (one-to-one, best match first).
 */
const SOURCES: { id: SiteId; name: string; prefix: string }[] = Object.values(SITES)
  .filter((s) => s.group !== 'cross')
  .map((s) => ({ id: s.id, name: s.tab, prefix: s.prefix }));
const VENUE_IDS: SiteId[] = Object.values(SITES).filter((s) => s.group === 'venue').map((s) => s.id);
const VENUE_HOSTS = [...new Set([...Object.values(SITES).filter((s) => s.group === 'venue').map((s) => new URL(s.url).hostname.replace(/^www\./, '')), 'pachaicons.com'])];

/** Each site's own suffix on page titles — not a difference. */
const TITLE_SUFFIXES = [/\s*[-|–]\s*festive events at five\s*$/i, /\s*\|\s*bohemia beach club\s*$/i, /\s*\|\s*penthouse dubai\s*$/i, /\s*\|\s*playa pacha\s*$/i, /\s*\|\s*pacha icons\s*$/i, /\s*\|\s*five hotels (&|and) resorts\s*$/i];
const stripSuffix = (t = '') => TITLE_SUFFIXES.reduce((s, r) => s.replace(r, ''), t).trim();

const GENERIC_URL = /(whatsapp|sevn\.ly\/?$|sevenrooms\.com\/(reservations|events|explore)\b|\/experience-five\/?$|\/(dubai\/)?events\/?$|^[^/]+\/?$|#tickets)/i;

function normUrl(u?: string): string {
  if (!u) return '';
  return u
    .replace(/[?#].*$/, '')
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}
function norm(text = ''): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ​-‏⁠﻿]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;?/g, ' ')
    .replace(/[’'`"“”]/g, '')
    .replace(/[^a-z0-9&]+/g, ' ')
    .trim();
}
const NAME_STOP = new Set('the at a an of and in on by for with | – - festive events five'.split(' '));
const words = (s = '') => new Set(norm(s).split(' ').filter((w) => w && !NAME_STOP.has(w)));
/** Each site's own brand words: "PARADISO | A SURREAL NYE" and "A SURREAL NYE | PARADISO" say the same thing. */
const BRAND = new Set(
  'paradiso tete goose island tap house jvc jbr soul st street dubai bling nightclub maiden shanghai mansion ronin pacha icons playa penthouse bohemia beach club five luxe palm jumeirah village hotels resorts festive events'.split(' '),
);
/** Same words once brand names, filler words and order are set aside. */
function sameWords(a: string, b: string): boolean {
  const bare = (x: string) => [...words(x)].filter((w) => !BRAND.has(w) && w !== '&').sort().join(' ');
  return bare(a) === bare(b);
}
/** Strict similarity: shared words / the longer name's words. */
function sameName(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
}
/** Copy is identical if equal after normalising, or one is a cut-down teaser of the other. */
function sameCopy(a = '', b = ''): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return true;
  if (x === y) return true;
  // A shorter card teaser that is an exact excerpt of the full copy is the same copy.
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 40 && long.includes(short.replace(/\s*\w*$/, ''));
}

/** The part of two texts that differs: common start and end trimmed, "…" where text was cut. */
function diffExcerpt(a: string, b: string): [string, string] {
  const A = a.split(/\s+/).filter(Boolean);
  const B = b.split(/\s+/).filter(Boolean);
  const w = (x?: string) => norm(x);
  let p = 0;
  while (p < A.length && p < B.length && w(A[p]) === w(B[p])) p++;
  let q = 0;
  while (q < A.length - p && q < B.length - p && w(A[A.length - 1 - q]) === w(B[B.length - 1 - q])) q++;
  const ctx = Math.min(p, 4);
  const cut = (W: string[]) => {
    const mid = W.slice(p - ctx, W.length - q);
    const text = mid.slice(0, 40).join(' ') + (mid.length > 40 ? ' …' : '');
    return `${p - ctx > 0 ? '… ' : ''}${mid.length > ctx ? text : `${text} (missing)`}${q > 0 && mid.length <= 40 ? ' …' : ''}`;
  };
  return [cut(A), cut(B)];
}

interface Entry extends SiteDetails {
  site: SiteId;
  siteName: string;
  key: string;
  urls: string[];
  /** The listing's own title, without the venue prefix festive adds ("GOOSE ISLAND TAP HOUSE JVC …") */
  cardTitle?: string;
  /** Festive's venue + page, to tell apart same-named events at different hotels (Goose Island JBR vs JVC) */
  place?: string;
}

/** Which hotel a festive listing is at, when its venue or page says so. */
const HUB_PLACE: Partial<Record<SiteId, RegExp>> = { fivepalm: /\bpalm\b/i, fiveluxe: /\bluxe\b|\bjbr\b/i, fivejvc: /\bjvc\b|jumeirah[- ]village/i };
const otherHotel = (place: string, hub: SiteId) =>
  !HUB_PLACE[hub]?.test(place) && Object.entries(HUB_PLACE).some(([id, re]) => id !== hub && re!.test(place));

export async function collectCross(): Promise<{ events: Record<string, EventRecord>; links: Record<string, LinkResult> }> {
  const entries: Entry[] = [];
  for (const s of SOURCES) {
    const snap = await getJSON<Snapshot>(`${s.prefix}latest`);
    if (!snap) continue;
    for (const e of Object.values(snap.events)) {
      if (e.transient || !e.details || !e.onHomepage) continue;
      const urls = new Set<string>();
      for (const u of [e.details.pageUrl, e.details.bookUrl, e.url, e.titleUrl, e.pageUrl]) {
        if (!u) continue;
        urls.add(normUrl(u));
        const f = snap.links[u]?.finalUrl;
        if (f) urls.add(normUrl(f));
      }
      entries.push({
        ...e.details,
        site: s.id,
        siteName: s.name,
        key: e.key,
        cardTitle: e.title,
        place: s.id === 'festive' ? `${e.venue ?? ''} ${e.pageUrl ?? ''}` : undefined,
        urls: [...urls].filter((u) => u && !GENERIC_URL.test(u) && !u.startsWith(normUrl(SITE))),
      });
    }
  }
  if (!entries.length) throw new Error('No site audits to compare yet — run the other audits first.');

  // A link shared by several events of the same site is that site's general booking / page, not an event's.
  const owners = new Map<string, Set<string>>();
  for (const e of entries) for (const u of e.urls) owners.set(u, (owners.get(u) ?? new Set()).add(`${e.site}|${e.key}`));
  const perSite = (u: string) => {
    const sites = [...(owners.get(u) ?? [])].map((x) => x.split('|')[0]);
    return sites.length !== new Set(sites).size;
  };
  for (const e of entries) e.urls = e.urls.filter((u) => !perSite(u));

  // 1. Same event page (or same booking page) → same event
  const parent = entries.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const byUrl = new Map<string, number>();
  entries.forEach((e, i) => {
    for (const u of e.urls) {
      const j = byUrl.get(u);
      if (j === undefined) byUrl.set(u, i);
      else parent[find(i)] = find(j);
    }
  });
  // 2. Hotel events: festive ↔ FIVE Palm by name + venue + date, one-to-one, best first
  const groupSites = (i: number) => new Set(entries.filter((_, k) => find(k) === find(i)).map((e) => e.site));
  const candidates: { score: number; a: number; b: number }[] = [];
  entries.forEach((a, i) => {
    if (a.site !== 'festive') return;
    entries.forEach((b, k) => {
      if (!isHub(b.site) || !a.iso || a.iso !== b.iso) return;
      if (a.place && otherHotel(a.place, b.site)) return;
      // The venue prefix festive puts before the title shouldn't count against a match.
      const score = Math.max(sameName(a.name, b.name), sameName(a.cardTitle ?? '', b.name));
      if (score >= 0.7) candidates.push({ score, a: i, b: k });
    });
  });
  const used = new Set<number>();
  for (const c of candidates.sort((x, y) => y.score - x.score)) {
    if (used.has(c.a) || used.has(c.b) || groupSites(c.a).has(entries[c.b].site) || groupSites(c.b).has('festive')) continue;
    parent[find(c.a)] = find(c.b);
    used.add(c.a);
    used.add(c.b);
  }

  const groups = new Map<number, Entry[]>();
  entries.forEach((e, i) => groups.set(find(i), [...(groups.get(find(i)) ?? []), e]));

  const events: Record<string, EventRecord> = {};
  const descriptionOwner = new Map<string, string>(); // normalised description → event name
  const shared = [...groups.values()].filter((g) => new Set(g.map((e) => e.site)).size > 1);

  // Prefer the venue's own page as the reference (Pacha ICONS is the master for ICONS nights), then festive, then the hotels.
  const order: SiteId[] = ['pachaicons', ...VENUE_IDS.filter((v) => v !== 'pachaicons'), 'festive', 'fivepalm', 'fiveluxe', 'fivejvc'];
  for (const g of shared) g.sort((a, b) => order.indexOf(a.site) - order.indexOf(b.site));
  const sharedKeys = new Map<string, number>();
  for (const g of shared) {
    const k = `${norm(g[0].name).replace(/\s+/g, '-').slice(0, 70)}-${g[0].iso ?? 'ongoing'}`;
    sharedKeys.set(k, (sharedKeys.get(k) ?? 0) + 1);
  }
  for (const g of shared) {
    const ref = g[0];
    const problems: Problem[] = [];
    const list = (pick: (e: Entry) => string | undefined) =>
      g
        .filter((e) => pick(e))
        .map((e) => `${e.siteName}: “${pick(e)}”`)
        .join('\n');
    const differs = (pick: (e: Entry) => string | undefined, same: (a: string, b: string) => boolean) => {
      const vals = g.map(pick).filter((v): v is string => !!v);
      return vals.some((v) => !same(v, vals[0]));
    };

    if (differs((e) => e.name, (a, b) => sameWording(a, b))) {
      problems.push({ id: 'name', severity: 'warning', title: 'Event name differs between sites', message: list((e) => e.name) });
    }
    if (differs((e) => e.iso, (a, b) => a === b)) {
      problems.push({ id: 'date', severity: 'critical', title: 'Date differs between sites', message: list((e) => e.iso && display(e.iso)) });
    }
    if (differs((e) => e.time, (a, b) => a === b)) {
      problems.push({ id: 'time', severity: 'warning', title: 'Start time differs between sites', message: list((e) => e.time) });
    }
    const fromPrice = (e: Entry) => (e.prices?.length ? `AED ${Math.min(...e.prices).toLocaleString('en-US')}` : undefined);
    if (differs(fromPrice, (a, b) => a === b)) {
      problems.push({
        id: 'price',
        severity: 'warning',
        title: '“From” price differs between sites',
        message: g
          .filter((e) => e.prices?.length)
          .map((e) => `${e.siteName}: ${e.prices!.map((p) => `AED ${p.toLocaleString('en-US')}`).join(' / ')}`)
          .join('\n'),
      });
    }
    // Copy: show exactly what differs, each site against the reference (the venue's own page first).
    const copyDiff = (pick: (e: Entry) => string | undefined) => {
      const base = g.find((e) => pick(e));
      if (!base) return '';
      return g
        .filter((e) => e !== base && pick(e) && !sameCopy(pick(base), pick(e)))
        .map((e) => {
          const [x, y] = diffExcerpt(pick(base)!, pick(e)!);
          return `${base.siteName}: “${x}”\n${e.siteName}: “${y}”`;
        })
        .join('\n');
    };
    if (differs((e) => e.description, sameCopy)) {
      problems.push({ id: 'description', severity: 'warning', title: 'Description differs between sites', message: copyDiff((e) => e.description) });
    }
    if (differs((e) => e.metaDescription, sameCopy)) {
      problems.push({ id: 'meta-description', severity: 'warning', title: 'SEO meta description differs between sites', message: copyDiff((e) => e.metaDescription) });
    }
    if (differs((e) => stripSuffix(e.seoTitle) || undefined, (a, b) => norm(a) === norm(b) || sameWording(a, b))) {
      problems.push({ id: 'seo-title', severity: 'warning', title: 'SEO title differs between sites', message: list((e) => stripSuffix(e.seoTitle) || undefined) });
    }
    if (differs((e) => stripSuffix(e.ogTitle) || undefined, (a, b) => norm(a) === norm(b) || sameWording(a, b))) {
      problems.push({ id: 'og-title', severity: 'warning', title: 'Social-share title differs between sites', message: list((e) => stripSuffix(e.ogTitle) || undefined) });
    }
    if (differs((e) => e.ogDescription, sameCopy)) {
      problems.push({ id: 'og-description', severity: 'warning', title: 'Social-share description differs between sites', message: copyDiff((e) => e.ogDescription) });
    }
    // Share image on each real page (FIVE Palm cards aren't pages)
    for (const e of g) {
      if (e.seoTitle) {
        if (!e.ogImage) problems.push({ id: `og-image:${e.site}`, severity: 'warning', title: `No social-share image on ${e.siteName}`, message: `${e.pageUrl} has no og:image.` });
        else if (/placeholder/i.test(e.ogImage)) problems.push({ id: `og-image:${e.site}`, severity: 'warning', title: `Placeholder social-share image on ${e.siteName}`, message: `${e.pageUrl} shares “${e.ogImage}”.` });
      }
    }

    // Same name and date at two venues (Goose Island JBR and JVC "Christmas Day Roast 2026"): both rows get the
    // reference site's id, so neither overwrites the other and keys stay the same from one audit to the next.
    const baseKey = `${norm(ref.name).replace(/\s+/g, '-').slice(0, 70)}-${ref.iso ?? 'ongoing'}`;
    const key = sharedKeys.get(baseKey)! > 1 ? `${baseKey}-${ref.site}` : baseKey;
    const desc = norm(ref.description);
    if (desc.length >= 80) {
      const other = descriptionOwner.get(desc);
      if (other && sameName(other, ref.name) < 0.8) {
        problems.push({ id: 'copied-description', severity: 'critical', title: 'Description copied from another event', message: `Same description as “${other}”.` });
      } else descriptionOwner.set(desc, ref.name);
    }

    events[key] = {
      key,
      title: ref.name,
      venue: '',
      categories: [],
      hotel: '',
      date: ref.iso ? display(ref.iso) : '',
      price: '',
      description: ref.description ?? '',
      url: ref.pageUrl ?? '',
      titleUrl: ref.pageUrl ?? '',
      onHomepage: true,
      inApi: true,
      crossSites: g.map(({ key: _k, urls: _u, cardTitle: _t, place: _p, ...rest }) => rest),
      bookings: g.map((e) => e.siteName),
      problems,
    };
  }

  // 3. Promoted on festive / FIVE Palm, but the venue no longer lists that page
  const venueListed = new Set(entries.filter((e) => VENUE_IDS.includes(e.site)).flatMap((e) => e.urls));
  for (const g of groups.values()) {
    if (g.some((e) => VENUE_IDS.includes(e.site))) continue;
    for (const e of g) {
      const venueUrl = e.urls.find((u) => VENUE_HOSTS.some((h) => u.startsWith(h)) && /\/events[^/]*\//.test(u));
      if (!venueUrl || venueListed.has(venueUrl)) continue;
      const key = `unlisted-${e.site}-${e.key}`.slice(0, 90);
      events[key] = {
        key,
        title: e.name,
        venue: '',
        categories: [],
        hotel: '',
        date: e.iso ? display(e.iso) : '',
        price: '',
        description: '',
        url: e.pageUrl ?? `https://${venueUrl}`,
        titleUrl: e.pageUrl ?? `https://${venueUrl}`,
        onHomepage: true,
        inApi: true,
        crossSites: [{ ...e }],
        bookings: [e.siteName],
        problems: [
          {
            id: 'not-listed',
            severity: 'warning',
            title: 'Promoted, but not listed on the venue site',
            message: `${e.siteName} links to ${venueUrl}, which isn’t on the venue’s events listing (removed, replaced or past).`,
          },
        ],
      };
    }
  }

  return { events, links: {} };
}
