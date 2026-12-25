import { descriptionProblems, findDateMentions } from './dates';
import { startTime } from './details';
import type { Problem } from './types';

interface Copy {
  name: string;
  /** The date line under the name ("Friday 25th December, from 12PM - 6PM") */
  title: string;
  text: string;
  html: string;
  price: string;
}

/** The copy guests read on a SevenRooms experience page: its name, the date line under it, the description and price. */
export function sevenRoomsCopy(body: string): Copy | undefined {
  const m = /var PRELOADED = JSON\.parse\("([\s\S]*?)"\);/.exec(body);
  if (!m) return undefined;
  try {
    const x = JSON.parse(JSON.parse(`"${m[1]}"`))?.main_experience;
    if (!x) return undefined;
    const html = String(x.description ?? '');
    const text = String(x.public_description_text ?? '') || html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    return { name: String(x.name ?? '').trim(), title: String(x.title ?? '').trim(), text, html, price: String(x.price_description ?? '').trim() };
  } catch {
    return undefined;
  }
}

const paragraphs = (html: string) =>
  [...html.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => m[1].replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** Typos and layout slips guests see: a sentence split over two paragraphs, a doubled word, a price with no currency. */
function formattingProblems(copy: Copy): { id: string; title: string; message: string }[] {
  const out: { id: string; title: string; message: string }[] = [];
  const ps = paragraphs(copy.html);
  for (let i = 0; i + 1 < ps.length; i++) {
    const a = ps[i];
    const b = ps[i + 1];
    // Ends mid-sentence (no punctuation) and the next paragraph carries on in lower case.
    if (/[a-z,]$/.test(a) && /^[a-z]/.test(b) && a.length > 20) {
      out.push({ id: `split:${i}`, title: 'Sentence split over two paragraphs', message: `“…${a.slice(-40)}” / “${b.slice(0, 40)}…”` });
      break;
    }
  }
  const doubled = /\b([A-Za-z]{2,})\s+\1\b/i.exec(copy.text);
  if (doubled && !/^(very|so|bye|ha|ho|no|chop|cha|la|cin|go|woo|yum|knock|tut|bora|na)$/i.test(doubled[1])) out.push({ id: `doubled:${doubled[1].toLowerCase()}`, title: 'Word repeated', message: `“${doubled[0]}”` });
  if (/^\d[\d,.]*$/.test(copy.price)) out.push({ id: 'price-currency', title: 'Price shown without currency', message: `The price reads just “${copy.price}”.` });
  return out;
}

/**
 * Copy checks for a SevenRooms booking page, against the event that links to it:
 * dates and weekdays in its date line and description, its start time, and typos guests would see.
 */
export function bookingCopyProblems(
  body: string,
  iso: string | undefined,
  label: string,
  url: string,
  opts: { time?: string; now?: Date } = {},
): Problem[] {
  const copy = sevenRoomsCopy(body);
  if (!copy) return [];
  const where = `SevenRooms experience “${copy.name}” — fix it in SevenRooms`;
  const out: Problem[] = [];
  if (iso) {
    out.push(
      ...descriptionProblems(`${copy.title} \n ${copy.text}`, iso).map((p) => ({
        ...p,
        id: `booking-copy:${p.id}`,
        title: `${p.title} on the “${label}” booking page`,
        message: `${p.message} (${where}.)`,
        url,
      })),
    );
    const theirs = startTime(copy.title);
    if (opts.time && theirs && theirs !== opts.time) {
      out.push({
        id: 'booking-copy:time',
        severity: 'warning',
        title: `Start time differs on the “${label}” booking page`,
        message: `The event starts at ${opts.time}, but the booking page says “${copy.title}” (${theirs}) (${where}).`,
        url,
      });
    }
  } else {
    // A weekly or undated card: a dated booking page whose dates have all passed is out of date.
    const now = opts.now ?? new Date();
    const today = now.toISOString().slice(0, 10);
    const said = findDateMentions(copy.title, now);
    if (said.length && said.every((m) => m.iso < today)) {
      out.push({
        id: 'booking-copy:past',
        severity: 'warning',
        title: `The “${label}” booking page is for a past date`,
        message: `It says “${copy.title}” (${where}).`,
        url,
      });
    }
  }
  for (const f of formattingProblems(copy)) {
    out.push({ id: `booking-copy:${f.id}`, severity: 'warning', title: `${f.title} on the “${label}” booking page`, message: `${f.message} (${where}).`, url });
  }
  return out;
}
