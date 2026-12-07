/**
 * Exact-wording checks. "Is it the same event?" checks elsewhere are deliberately tolerant (they catch wrong
 * links); these catch wording differences — "New Year's" vs "New Year's Eve" is a different night.
 *
 * Ignored: case, accents, punctuation / separators ("|", "–", "—"), and venue / brand names wherever they
 * sit ("PARADISO | A SURREAL NYE" = "A Surreal NYE | Paradiso"). Every other word must match.
 */

/** Venue and site names that sites add around an event name. Longest first. */
const BRANDS = [
  'goose island tap house jvc',
  'goose island tap house jbr',
  'goose island tap house',
  'goose island jvc',
  'goose island jbr',
  'goose island',
  'five jumeirah village',
  'five palm jumeirah',
  'five luxe jbr',
  'five hotels and resorts',
  'five hotels & resorts',
  'festive events at five',
  'the penthouse dubai',
  'the penthouse',
  'penthouse dubai',
  'penthouse',
  'bohemia beach club',
  'bohemia',
  'playa pacha',
  'pacha icons dubai',
  'pacha icons',
  'paradiso dubai',
  'paradiso',
  'tete a tete five luxe jbr',
  'tete a tete',
  'soul street dubai',
  'soul street',
  'soul st',
  'bling nightclub',
  'bling',
  'maiden shanghai dubai',
  'maiden shanghai',
  'the mansion dubai',
  'the mansion',
  'mansion',
  'ronin',
  'mimis pool club',
  'cinque trattoria',
  'cinque',
  'cielo',
  'numa',
  'praia',
  'beach by five',
  'the delisserie',
  'indo warehouse at the penthouse',
];

/** Lowercase words, accents and punctuation gone ("New Year’s Eve —" → "new years eve"). */
export function plain(s = ''): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;?/g, ' ')
    .replace(/[’'`´]/g, '')
    .replace(/\band\b/g, '&')
    .replace(/[^a-z0-9&]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*';
const DAYNAME = '(?:mon|tues|tue|wednes|wed|thurs|thu|fri|satur|sat|sun)(?:day)?s?';
/** Date / time / schedule wording that booking systems add to a name ("| 12 DECEMBER FROM 10PM"). Times and dates are checked on their own. */
const SCHEDULE = [
  new RegExp(`\\b(?:${DAYNAME} )?\\d{1,2}(?:st|nd|rd|th)? ${MONTH}(?: \\d{4})?\\b`, 'g'),
  new RegExp(`\\b(?:${DAYNAME} )?${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?: \\d{4})?\\b`, 'g'),
  new RegExp(`\\bevery ${DAYNAME}\\b`, 'g'),
  /\b(?:from )?\d{1,2}(?: \d{2})? ?(?:am|pm)(?: ?(?:to|until|till) ?\d{1,2}(?: \d{2})? ?(?:am|pm))?\b/g,
  /\b(?:from )?\d{1,2} ?- ?\d{1,2} ?(?:am|pm)\b/g,
  /\b(?:until|till) late\b/g,
  /\bavailable throughout \w+\b/g,
];

/** One part of a name ("HOUSE RULES", "ERAN & CHARMEINE"): plain words, no brand, no schedule. */
function part(seg: string, brands: string[]): string {
  let x = ` ${plain(seg)} `;
  for (const r of SCHEDULE) x = x.replace(r, ' ');
  for (const b of brands) x = x.split(` ${b} `).join(' | ');
  return x
    .split('|')
    .map((p) => p.replace(/\s+/g, ' ').trim().replace(/^(at|by|presents|in|x|from|on)\s+/, '').replace(/\s+(at|by|presents|in|x|from|on)$/, '').replace(/^(at|by|presents|in|x|from|on|&)$/, '').replace(/^&\s+|\s+&$/g, '').trim())
    .filter(Boolean)
    .join(' ');
}

/** The event's own words, part by part ("HOUSE RULES | ERAN & CHARMEINE" → ["house rules", "eran & charmeine"]). */
export function eventParts(s = '', extraBrands: string[] = []): string[] {
  const brands = [...extraBrands.map(plain).filter(Boolean), ...BRANDS.map(plain)].sort((a, b) => b.length - a.length);
  return s
    .split(/\s+[|–—•·]\s+|\s*\|\s*|\s+-\s+/)
    .map((seg) => part(seg, brands))
    .filter(Boolean);
}
export const eventWords = (s = '', extraBrands: string[] = []) => eventParts(s, extraBrands).join(' ');

/**
 * Same wording once brand names, dates / times and punctuation are set aside; the order of "|" parts doesn't
 * matter. With `partOf`, a booking system's shorter name may leave parts out ("MASH-UP FRIDAYS" for
 * "Mash Up Fridays | Throwback Night Dubai") — but every part it does show must be word for word.
 */
export function sameWording(a: string, b: string, extraBrands: string[] = [], opts: { partOf?: boolean } = {}): boolean {
  const x = eventParts(a, extraBrands);
  const y = eventParts(b, extraBrands);
  if (!x.length || !y.length) return true;
  if ([...x].sort().join(' | ') === [...y].sort().join(' | ')) return true;
  // The same words split differently ("TOYROOM NEW YEAR'S EVE" vs "TOYROOM | NEW YEAR'S EVE")
  if (x.join(' ') === y.join(' ')) return true;
  if (opts.partOf) return y.every((p) => x.includes(p)) || x.every((p) => y.includes(p));
  return false;
}

/** Every part of the name appears, word for word, in a longer text (e.g. a listing card's text). */
export function wordingIn(name: string, text: string, extraBrands: string[] = []): boolean {
  const parts = eventParts(name, extraBrands);
  const brands = [...extraBrands.map(plain).filter(Boolean), ...BRANDS.map(plain)].sort((a, b) => b.length - a.length);
  const hay = ` ${plain(text)} `;
  const bare = ` ${part(text, brands).replace(/\|/g, ' ')} `;
  return parts.every((p) => hay.includes(` ${p} `) || bare.includes(` ${p} `));
}

/** Copy is the same if equal, or one is a word-for-word excerpt of the other (a card's shortened teaser). */
export function sameCopy(a = '', b = ''): boolean {
  const x = plain(a);
  const y = plain(b);
  if (!x || !y || x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 40 && long.includes(short.replace(/\s*\w*$/, ''));
}
