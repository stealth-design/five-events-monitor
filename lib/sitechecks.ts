import type { EventRecord } from './types';

/** An event's name without dates, times or the "| Venue" tail, so weekly nights of one series count as one. */
const series = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b\d{1,2}(st|nd|rd|th)?\b|\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|\b20\d\d\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Checks across one site's events: a description copied word for word onto a different event, and one
 * social-share image used for different events (each shared link would preview the wrong event).
 */
export function siteWideProblems(events: Record<string, EventRecord>): void {
  const list = Object.values(events).filter((e) => !e.transient && e.details);
  const byDescription = new Map<string, EventRecord[]>();
  const byImage = new Map<string, EventRecord[]>();
  for (const e of list) {
    const d = norm(e.details?.description ?? '');
    if (d.length >= 120) byDescription.set(d, [...(byDescription.get(d) ?? []), e]);
    const img = (e.details?.ogImage ?? '').replace(/[?#].*$/, '');
    if (img) byImage.set(img, [...(byImage.get(img) ?? []), e]);
  }
  const flag = (group: EventRecord[], id: string, title: string, message: (others: string) => string) => {
    const kinds = new Set(group.map((e) => series(e.title)));
    if (kinds.size < 2) return; // the same weekly night on several dates
    for (const e of group) {
      const others = [...new Set(group.filter((x) => series(x.title) !== series(e.title)).map((x) => `“${x.title}”`))].slice(0, 3).join(', ');
      if (!others || e.problems?.some((p) => p.id === id)) continue;
      e.problems = [...(e.problems ?? []), { id, severity: 'warning', title, message: message(others) }];
    }
  };
  for (const g of byDescription.values()) flag(g, 'same-description', 'Same description as another event', (o) => `Its description is word for word the same as ${o}. One of them was probably copied and not updated.`);
  for (const [img, g] of byImage) flag(g, 'same-share-image', 'Same social-share image as another event', (o) => `It shares the same preview image as ${o} (${img.split('/').pop()}), so a shared link may show the wrong event.`);
}
