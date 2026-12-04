import type { EventRecord, Problem } from './types';

/**
 * SEO and social-share checks for an event's own page, on every site. They run on pages the audit opened
 * (details carry the page's tags: seoTitle is set, even if empty); cards that only open another site have no
 * tags of their own and are skipped. Ids match the restaurant sites' existing "no-meta-description", so an
 * issue already accepted there stays accepted.
 */
export function seoProblems(e: EventRecord): Problem[] {
  const d = e.details;
  if (!d || d.seoTitle === undefined || !d.pageUrl) return [];
  const out: Problem[] = [];
  const add = (id: string, title: string, message: string) => out.push({ id, severity: 'warning', title, message, url: d.pageUrl });
  if (!d.seoTitle) add('no-seo-title', 'No SEO title', 'The page has no <title>, so Google results and browser tabs show the address instead.');
  if (!d.metaDescription) {
    add('no-meta-description', 'No SEO meta description', 'The page has no meta description, so Google results and link previews make up their own snippet.');
  }
  if (!d.ogTitle) add('no-og-title', 'No social-share title', 'The page has no og:title, so WhatsApp, Instagram and other link previews guess one.');
  if (!d.ogDescription) add('no-og-description', 'No social-share description', 'The page has no og:description, so link previews show no text or a random part of the page.');
  if (!d.ogImage) add('no-og-image', 'No social-share image', 'The page has no og:image, so links shared on WhatsApp or social media show no picture.');
  else if (/placeholder|default[-_]?image|no[-_]?image/i.test(d.ogImage)) {
    add('placeholder-og-image', 'Placeholder social-share image', `Links shared on WhatsApp or social media show a placeholder picture: ${d.ogImage}`);
  }
  return out;
}
