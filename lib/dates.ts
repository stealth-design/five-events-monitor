import type { EventRecord } from './types';

/**
 * Works out when an event is over, from what the festive site shows:
 *   date badge "THURS 24" / "FRI 01" / "DEC 1-31", or
 *   description text such as "Available from the 18th November to 30th December".
 * Returns undefined when there's no clear end date (those stay manual).
 */
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON_ABBR = MONTHS.map((m) => m.slice(0, 3));
const DUBAI_OFFSET_MS = 4 * 60 * 60_000;
/** Overnight events (NYE parties) run past midnight — treat as over at 06:00 Dubai the next morning. */
const GRACE_HOURS = 30;

/** Festive season months: Nov/Dec belong to the season's first year, Jan to the next. */
function seasonYear(month: number, now: Date): number {
  const nowMonth = now.getUTCMonth();
  const startYear = nowMonth <= 5 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
  return month <= 5 ? startYear + 1 : startYear;
}

function endOf(day: number, month: number, now: Date): Date {
  const y = seasonYear(month, now);
  return new Date(Date.UTC(y, month, day) - DUBAI_OFFSET_MS + GRACE_HOURS * 3_600_000);
}

export function eventEndsAt(e: Pick<EventRecord, 'date' | 'description'>, now = new Date()): Date | undefined {
  const date = (e.date ?? '').trim().toUpperCase();

  // "WED 02 DEC 2026" — full date with year (The Penthouse)
  const full = /(\d{1,2})\s+([A-Z]{3})[A-Z]*\s+(\d{4})/.exec(date);
  if (full && MON_ABBR.includes(full[2].toLowerCase())) {
    const mi = MON_ABBR.indexOf(full[2].toLowerCase());
    return new Date(Date.UTC(Number(full[3]), mi, Number(full[1])) - DUBAI_OFFSET_MS + GRACE_HOURS * 3_600_000);
  }

  // "DEC 1-31" / "DEC 24"
  const ranged = /^([A-Z]{3})\s+(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/.exec(date);
  if (ranged && MON_ABBR.includes(ranged[1].toLowerCase())) {
    return endOf(Number(ranged[3] ?? ranged[2]), MON_ABBR.indexOf(ranged[1].toLowerCase()), now);
  }

  // "THURS 24" / "FRI 01" — weekday + day number; month implied by the festive season.
  const day = /(\d{1,2})$/.exec(date);
  if (day) {
    const n = Number(day[1]);
    return endOf(n, n <= 10 ? 0 : 11, now); // 1–10 → January, otherwise December
  }

  // Description: take the last "30th December"-style date mentioned.
  const mentions = [...(e.description ?? '').matchAll(/(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december)/gi)];
  const last = mentions[mentions.length - 1];
  if (last) return endOf(Number(last[1]), MONTHS.indexOf(last[2].toLowerCase()), now);

  return undefined;
}

export function hasEnded(e: Pick<EventRecord, 'date' | 'description'>, now = new Date()): boolean {
  const end = eventEndsAt(e, now);
  return !!end && end.getTime() < now.getTime();
}

export const fmtDay = (d: Date) =>
  d.toLocaleDateString('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short' });

// ---------------------------------------------------------------------------
// Weekday / date consistency in page text ("Thursday, 5 December" when 5 Dec is a Saturday)

const WEEKDAYS: [RegExp, number][] = [
  [/^sun(day)?$/i, 0],
  [/^mon(day)?$/i, 1],
  [/^tue(s|sday)?$/i, 2],
  [/^wed(nesday)?$/i, 3],
  [/^thu(r|rs|rsday)?$/i, 4],
  [/^fri(day)?$/i, 5],
  [/^sat(urday)?$/i, 6],
];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const WD = '(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|wed|thurs|thur|thu|fri|sat)';
const MON = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)';
const ORD = '(?:st|nd|rd|th)?';
const NOT_FIXTURE = '(?<!\\b(?:vs?|versus)\\.?\\s{1,3})';

export interface WeekdayMistake {
  /** The text as written, e.g. "Thursday, 5 December" */
  said: string;
  /** e.g. "5 Dec 2026" */
  date: string;
  /** The real weekday, e.g. "Saturday" */
  actual: string;
}

/**
 * Finds weekday + date pairs whose weekday is wrong for that date. The year comes from `ref`
 * (the event's date when known): a January mention next to a December event is the next year.
 */
/** Failed-check entries for wrong weekdays (one per distinct mistake). */
export function weekdayProblems(text: string, ref?: Date) {
  return findWrongWeekdays(text, ref).map((w) => ({
    id: `weekday:${w.said.toLowerCase()}`,
    severity: 'warning' as const,
    title: 'Wrong weekday in the text',
    message: `Says “${w.said}”, but ${w.date} is a ${w.actual}.`,
  }));
}

export function findWrongWeekdays(text: string, ref: Date = new Date()): WeekdayMistake[] {
  const out: WeekdayMistake[] = [];
  const seen = new Set<string>();
  const patterns = [
    // "Thursday, 5 December" / "Sat 5th Dec" / "Friday the 25th of December"
    // Not a team code in a fixture list ("EVERTON vs SUN December 26" = Sunderland).
    new RegExp(`${NOT_FIXTURE}\\b${WD}\\.?,?\\s+(?:the\\s+)?(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MON}\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi'),
    // "Friday, December 25th" / "Sat Dec 5"
    new RegExp(`${NOT_FIXTURE}\\b${WD}\\.?,?\\s+${MON}\\.?\\s+(\\d{1,2})${ORD}\\b(?:,?\\s+(\\d{4})\\b)?`, 'gi'),
  ];
  patterns.forEach((re, i) => {
    for (const m of text.matchAll(re)) {
      const [wdText, dayText, monText] = i === 0 ? [m[1], m[2], m[3]] : [m[1], m[3], m[2]];
      const said = WEEKDAYS.find(([r]) => r.test(wdText))?.[1];
      const month = MON_ABBR.indexOf(monText.slice(0, 3).toLowerCase());
      const day = Number(dayText);
      if (said === undefined || month < 0 || day < 1 || day > 31) continue;
      // Same festive-season year logic as the rest of the app, anchored on the event's date.
      // A year written next to the date ("WED, 13 JANUARY 2027") is used as is.
      let year = ref.getUTCFullYear();
      if (m[4]) year = Number(m[4]);
      else if (month <= 5 && ref.getUTCMonth() >= 9) year++;
      else if (month >= 9 && ref.getUTCMonth() <= 5) year--;
      const d = new Date(Date.UTC(year, month, day));
      if (d.getUTCMonth() !== month) continue; // e.g. 31 November
      const actual = d.getUTCDay();
      const key = `${m[0].toLowerCase()}`;
      if (actual !== said && !seen.has(key)) {
        seen.add(key);
        out.push({
          said: m[0].replace(/\s+/g, ' ').trim(),
          date: `${day} ${MON_ABBR[month][0].toUpperCase()}${MON_ABBR[month].slice(1)} ${year}`,
          actual: DAY_NAMES[actual],
        });
      }
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Dates written in descriptions vs the event's date

const MENTION = new RegExp(
  `(?:\\b(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MON}\\b|\\b${MON}\\.?\\s+(\\d{1,2})${ORD}\\b)(?:,?\\s+(\\d{4}))?`,
  'gi',
);

/** Every "5 December" / "Dec 9" / "31st December 2026" in the text, as ISO dates (year from `ref`). */
export function findDateMentions(text: string, ref: Date = new Date()): { said: string; iso: string; withYear?: boolean }[] {
  const out: { said: string; iso: string; withYear?: boolean }[] = [];
  for (const m of text.matchAll(MENTION)) {
    const day = Number(m[1] ?? m[4]);
    const monText = m[2] ?? m[3];
    const month = MON_ABBR.indexOf(monText.slice(0, 3).toLowerCase());
    if (month < 0 || day < 1 || day > 31) continue;
    let year = m[5] ? Number(m[5]) : ref.getUTCFullYear();
    if (!m[5]) {
      if (month <= 5 && ref.getUTCMonth() >= 9) year++;
      else if (month >= 9 && ref.getUTCMonth() <= 5) year--;
    }
    const d = new Date(Date.UTC(year, month, day));
    if (d.getUTCMonth() !== month) continue;
    out.push({ said: m[0].replace(/\s+/g, ' ').trim(), iso: d.toISOString().slice(0, 10), withYear: !!m[5] });
  }
  return out;
}

const fmtIso = (iso: string) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return `${DAY_NAMES[d.getUTCDay()].slice(0, 3)} ${d.getUTCDate()} ${MON_ABBR[d.getUTCMonth()][0].toUpperCase()}${MON_ABBR[d.getUTCMonth()].slice(1)} ${d.getUTCFullYear()}`;
};

/**
 * Description checks for a single-date event: it should exist, and if it mentions dates at least one of
 * them should be the event's date (±1 day for overnight events). Weekday mistakes are reported too.
 */
export function descriptionProblems(description: string, eventIso?: string, opts: { required?: boolean } = {}) {
  const problems: { id: string; severity: 'warning'; title: string; message: string }[] = [];
  const text = description.trim();
  if (!text) {
    if (opts.required) problems.push({ id: 'no-description', severity: 'warning', title: 'No description', message: 'The event has no description text.' });
    return problems;
  }
  const ref = eventIso ? new Date(`${eventIso}T12:00:00Z`) : undefined;
  problems.push(...weekdayProblems(text, ref));
  if (eventIso) {
    const mentions = findDateMentions(text, ref);
    const target = Date.parse(`${eventIso}T12:00:00Z`);
    const isNear = (m: { iso: string }) => Math.abs(Date.parse(`${m.iso}T12:00:00Z`) - target) <= 36 * 3_600_000;
    const near = mentions.some(isNear);
    // A full date with the wrong year ("1st of January 2026" on a 2027 event) is wrong even when the text
    // also has the right date somewhere else.
    const wrongYear = mentions.find((m) => m.withYear && !isNear(m) && m.iso.slice(5) === eventIso.slice(5));
    if (wrongYear) {
      problems.push({
        id: `description-year:${wrongYear.iso}`,
        severity: 'warning',
        title: 'Description gives the wrong year',
        message: `The description says “${wrongYear.said}”, but the event is on ${fmtIso(eventIso)}.`,
      });
    } else if (mentions.length && !near) {
      problems.push({
        id: `description-date:${mentions.map((m) => m.iso).join(',')}`,
        severity: 'warning',
        title: 'Description gives a different date',
        message: `The description says “${mentions[0].said}” (${fmtIso(mentions[0].iso)}), but the event is on ${fmtIso(eventIso)}.`,
      });
    }
    // A single day named on its own ("savour your Sunday by the sea") that isn't the event's day.
    // Only when the text names exactly one day, so weekly copy ("Thursdays & Fridays") isn't flagged.
    if (!problems.some((p) => p.id.startsWith('description-') || p.id.startsWith('weekday:'))) {
      const days = [...new Set([...text.matchAll(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)s?\b/gi)].map((m) => m[1].toLowerCase()))];
      const actual = DAY_NAMES[new Date(`${eventIso}T12:00:00Z`).getUTCDay()];
      if (days.length === 1 && days[0] !== actual.toLowerCase()) {
        problems.push({
          id: `description-day:${days[0]}`,
          severity: 'warning',
          title: 'Description names a different day',
          message: `The description talks about ${days[0][0].toUpperCase()}${days[0].slice(1)}, but the event is on ${fmtIso(eventIso)} (a ${actual}).`,
        });
      }
    }
  }
  return problems;
}

/** Compares a date shown somewhere (card, listing, page) with the event's date. */
export function shownDateProblem(where: string, shown: string, eventIso: string | undefined, id: string) {
  if (!eventIso || !shown) return [];
  const ref = new Date(`${eventIso}T12:00:00Z`);
  const problems: { id: string; severity: 'critical' | 'warning'; title: string; message: string }[] = [
    ...weekdayProblems(shown, ref).map((p) => ({ ...p, id: `${id}:${p.id}`, title: `Wrong weekday on the ${where}` })),
  ];
  const mentions = findDateMentions(shown, ref);
  if (mentions.length && !mentions.some((m) => m.iso === eventIso)) {
    problems.push({
      id: `${id}:date`,
      severity: 'critical',
      title: `${where[0].toUpperCase()}${where.slice(1)} shows a different date`,
      message: `The ${where} says “${shown}”, but the event is on ${fmtIso(eventIso)}.`,
    });
  }
  return problems;
}
