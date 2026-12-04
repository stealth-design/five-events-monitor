import { catLabel, hotelLabel } from './config';
import { eventEndsAt, fmtDay } from './dates';
import { isBad } from './links';
import type { Change, EventRecord, Snapshot } from './types';

export const eventName = (e: EventRecord) =>
  e.venue && !e.title.toLowerCase().includes(e.venue.toLowerCase()) ? `${e.venue} – ${e.title}` : e.title;

const FIELDS: { key: keyof EventRecord; label: string; fmt?: (v: unknown) => string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'venue', label: 'Venue' },
  { key: 'price', label: 'Price' },
  { key: 'date', label: 'Date' },
  { key: 'hotel', label: 'Hotel', fmt: (v) => hotelLabel(String(v)) },
  { key: 'categories', label: 'Category', fmt: (v) => (v as string[]).map(catLabel).join(', ') },
  { key: 'description', label: 'Description' },
  { key: 'url', label: 'Booking link', fmt: (v) => String(v ?? '').replace(/\/+$/, '') },
  { key: 'titleUrl', label: 'Title link', fmt: (v) => String(v ?? '').replace(/\/+$/, '') },
  { key: 'checkout', label: 'Checkout event', fmt: (v) => String(v ?? '') },
];

/** Image addresses differ in size / crop parameters between visits: compare the image itself. */
const imageId = (v: unknown) => String(v ?? '').replace(/[?#].*$/, '').replace(/\/v1\/.*$/, '');
const text = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
/** What the audit reads from each event page, beyond the card fields above. */
const DETAIL_FIELDS: { key: keyof NonNullable<EventRecord['details']>; label: string; fmt: (v: unknown) => string }[] = [
  { key: 'description', label: 'Description', fmt: text },
  { key: 'time', label: 'Start time', fmt: text },
  { key: 'prices', label: 'Prices (AED)', fmt: (v) => ((v as number[] | undefined) ?? []).join(' / ') },
  { key: 'seoTitle', label: 'SEO title', fmt: text },
  { key: 'metaDescription', label: 'SEO meta description', fmt: text },
  { key: 'ogTitle', label: 'Social-share title', fmt: text },
  { key: 'ogDescription', label: 'Social-share description', fmt: text },
  { key: 'ogImage', label: 'Social-share image', fmt: imageId },
];

const show = (v: string) => (v ? `“${v.length > 140 ? v.slice(0, 140) + '…' : v}”` : '(empty)');

/**
 * Everything that differs between two snapshots, most severe first.
 * `wpEdits` adds "edited in WordPress" entries (timestamp changed, nothing visible
 * changed) — useful as a one-off alert between audits, but not an open issue:
 * e.g. drafting then re-publishing an event bumps the timestamp forever.
 */
/** Same destination page = same event (a renamed card keeps its link). */
export const sameTarget = (u?: string) =>
  (u ?? '').replace(/[?#].*$/, '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '').toLowerCase();

/** An event missing from `to` that reappears under another key with the same page → renamed. */
export function renamedTo(prev: EventRecord, key: string, to: Snapshot): EventRecord | undefined {
  const target = sameTarget(prev.url);
  if (!target || to.events[key]) return undefined;
  return Object.values(to.events).find((e) => e.key !== key && !e.transient && sameTarget(e.url) === target);
}

export function diffSnapshots(
  from: Snapshot,
  to: Snapshot,
  { wpEdits = true, fixes = true, now = new Date() }: { wpEdits?: boolean; fixes?: boolean; now?: Date } = {},
): Change[] {
  const changes: Change[] = [];
  const removedUrls = new Set<string>();

  for (const [key, e] of Object.entries(to.events)) {
    const prev = from.events[key];
    if (!prev && e.transient) continue; // reported through its failed check instead
    // A renamed event (an old key with the same page disappeared) is reported as a rename below, not as new.
    if (!prev && Object.entries(from.events).some(([k, x]) => !to.events[k] && renamedTo(x, k, to)?.key === key)) continue;
    if (!prev) {
      changes.push({
        type: 'event_added',
        severity: 'info',
        eventKey: key,
        title: `New event: ${eventName(e)}`,
        detail: e.onHomepage
          ? [e.categories.map(catLabel).join(', '), hotelLabel(e.hotel), e.date, e.price].filter(Boolean).join(' · ')
          : 'Published in WordPress but not shown on the homepage',
        url: e.url,
      });
      continue;
    }

    if (prev.onHomepage && !e.onHomepage) {
      changes.push({
        type: 'event_hidden',
        severity: 'warning',
        eventKey: key,
        title: `Removed from homepage: ${eventName(prev)}`,
        detail: 'Still published in WordPress, but no longer listed on the festive homepage.',
        url: e.url,
      });
      continue;
    }
    if (!prev.onHomepage && e.onHomepage) {
      changes.push({
        type: 'event_shown',
        severity: 'info',
        eventKey: key,
        title: `Now on homepage: ${eventName(e)}`,
        detail: [e.categories.map(catLabel).join(', '), hotelLabel(e.hotel), e.price].filter(Boolean).join(' · '),
        url: e.url,
      });
      continue;
    }

    let fieldChanged = false;
    if (e.onHomepage) {
      for (const f of FIELDS) {
        if (e.rolling && (f.key === 'date' || f.key === 'checkout' || f.key === 'price')) continue;
        // Across-sites rows: link and copy are just the reference site's page — differences are their own checks.
        if (e.crossSites && (f.key === 'url' || f.key === 'titleUrl' || f.key === 'description')) continue;
        const fmt = f.fmt ?? ((v: unknown) => String(v ?? ''));
        const a = fmt(prev[f.key]);
        const b = fmt(e[f.key]);
        if (a !== b) {
          fieldChanged = true;
          changes.push({
            type: 'field_changed',
            severity: f.key === 'url' || f.key === 'hotel' || f.key === 'categories' ? 'warning' : 'info',
            eventKey: key,
            title: `${f.label} changed: ${eventName(e)}`,
            detail: `${show(a)} → ${show(b)}`,
            url: e.url,
          });
        }
      }
    }
    // Page details (description, time, prices, SEO and share tags). Only fields both audits read are compared,
    // so a check added later doesn't report everything as changed once; card fields above aren't repeated.
    if (e.onHomepage && !e.crossSites && prev.details && e.details) {
      for (const f of DETAIL_FIELDS) {
        if (!(f.key in prev.details) || !(f.key in e.details)) continue;
        if (f.key === 'description' && (text(prev.description) === text(prev.details.description) || text(e.description) === text(e.details.description))) continue;
        if (f.key === 'prices' && (prev.price || e.price)) continue;
        const a = f.fmt(prev.details[f.key]);
        const b = f.fmt(e.details[f.key]);
        if (a === b) continue;
        fieldChanged = true;
        changes.push({
          type: 'field_changed',
          severity: 'info',
          eventKey: key,
          title: `${f.label} changed: ${eventName(e)}`,
          detail: `${show(a)} → ${show(b)}`,
          url: e.details.pageUrl ?? e.url,
        });
      }
    }
    if (wpEdits && !fieldChanged && prev.modified && e.modified && prev.modified !== e.modified) {
      changes.push({
        type: 'wp_edited',
        severity: 'info',
        eventKey: key,
        title: `Edited in WordPress: ${eventName(e)}`,
        detail: `Event page was updated (${e.modified.replace('T', ' ')} GMT); homepage card unchanged.`,
        url: e.url,
      });
    }
  }

  for (const [key, prev] of Object.entries(from.events)) {
    if (to.events[key] || prev.transient) continue;
    const renamed = renamedTo(prev, key, to);
    if (renamed) {
      if (!from.events[renamed.key] && renamed.title !== prev.title) {
        changes.push({
          type: 'field_changed',
          severity: 'info',
          eventKey: renamed.key,
          title: `Renamed: ${eventName(renamed)}`,
          detail: `“${eventName(prev)}” → “${eventName(renamed)}” (same page).`,
          url: renamed.url,
        });
      }
      continue;
    }
    const page = prev.pageUrl ?? prev.url;
    for (const u of [prev.url, prev.titleUrl, page]) removedUrls.add(u);
    const status = to.links[page];
    const gone = status?.status === 'broken';
    const endsAt = eventEndsAt(prev, now);
    if (endsAt && endsAt.getTime() < now.getTime()) {
      changes.push({
        type: 'event_ended',
        severity: 'info',
        eventKey: key,
        title: `Ended: ${eventName(prev)}`,
        detail: `Taken down after its date (${fmtDay(endsAt)}), as expected. Removed from the baseline automatically.`,
        url: page,
      });
      continue;
    }
    changes.push({
      type: gone ? 'event_unpublished' : 'event_removed',
      severity: 'critical',
      eventKey: key,
      title: `${gone ? 'Unpublished / draft' : 'Removed'}: ${eventName(prev)}`,
      detail: gone
        ? `No longer published and its page now returns ${status.code}. It was set to draft, made private or deleted.`
        : `No longer listed on the site${prev.date ? ` (was for ${prev.date})` : ''}${status ? `; its page still returns ${status.code || 'no response'}` : ''}.`,
      url: page,
    });
  }

  for (const [url, now] of Object.entries(to.links)) {
    if (removedUrls.has(url)) continue;
    const before = from.links[url];
    const owner = Object.values(to.events).find((e) => e.url === url || e.titleUrl === url || e.pageUrl === url || !!e.otherLinks?.includes(url));
    // Links of events that are gone are covered by the removed/unpublished change above.
    if (!owner) continue;
    // A link in the menu / banner / footer of every page belongs to the site, not to one event.
    const listed = Object.values(to.events).filter((e) => !e.transient);
    const everywhere = listed.length >= 3 && listed.every((e) => e.otherLinks?.includes(url));
    const name = everywhere ? 'on every event page (menu, banner or footer)' : eventName(owner);
    if (isBad(now.status) && !isBad(before?.status)) {
      // Booking / event links are critical; menu, footer and description links are warnings.
      const isEventLink = owner.url === url || owner.titleUrl === url || owner.pageUrl === url;
      changes.push({
        type: 'link_broken',
        severity: isEventLink ? 'critical' : 'warning',
        eventKey: owner.key,
        title: `Broken link: ${name}`,
        detail: `${url} returns ${now.code || 'no response'}${now.code === 404 ? ' (page not found)' : ''}${
          owner.pageUrl && to.links[owner.pageUrl]?.finalUrl && !owner.pageUrl.includes(new URL(to.links[owner.pageUrl].finalUrl!).hostname.replace(/^www\./, ''))
            ? ` — the link is on ${new URL(to.links[owner.pageUrl].finalUrl!).hostname}, where this page redirects`
            : ''
        }.`,
        url,
      });
    } else if (now.status === 'ok' && isBad(before?.status)) {
      changes.push({
        type: 'link_recovered',
        severity: 'info',
        eventKey: owner.key,
        title: `Link working again: ${name}`,
        detail: `${url} loads again (previously ${before?.code || 'no response'}).`,
        url,
      });
    }
  }

  // Failed checks (e.g. a booking button opening another event): new ones are issues, cleared ones are reported fixed.
  for (const [key, e] of Object.entries(to.events)) {
    const before = new Map((from.events[key]?.problems ?? []).map((p) => [p.id, p]));
    const now = new Set((e.problems ?? []).map((p) => p.id));
    for (const p of e.problems ?? []) {
      if (before.has(p.id)) continue;
      changes.push({ type: 'check_failed', severity: p.severity, eventKey: key, title: `${p.title}: ${eventName(e)}`, detail: p.message, url: p.url ?? e.url });
    }
    if (!from.events[key] || !fixes) continue;
    for (const p of before.values()) {
      if (now.has(p.id)) continue;
      changes.push({ type: 'check_passed', severity: 'info', eventKey: key, title: `Fixed: ${p.title.toLowerCase()} – ${eventName(e)}`, detail: 'This check passes now.', url: e.url });
    }
  }

  const rank = { critical: 0, warning: 1, info: 2 };
  return changes.sort((a, b) => rank[a.severity] - rank[b.severity]);
}
