import { clean, decode } from './scrape';

/** SEO / social-share tags of a page. */
export function pageMeta(html: string) {
  const tag = (name: string) => {
    const t = new RegExp(`<meta\\b[^>]*\\b(?:name|property)="${name}"[^>]*>`, 'i').exec(html)?.[0] ?? '';
    return clean(decode(/\bcontent="([^"]*)"/i.exec(t)?.[1] ?? ''));
  };
  return {
    seoTitle: clean(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? ''),
    metaDescription: tag('description'),
    ogTitle: tag('og:title'),
    ogDescription: tag('og:description'),
    ogImage: tag('og:image'),
  };
}

/** First start time in a text: "8 PM", "8:30PM", "from 7pm", "20:00" → "20:00". */
export function startTime(text: string): string | undefined {
  const ampm = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i.exec(text);
  if (ampm) {
    let h = Number(ampm[1]) % 12;
    if (/pm/i.test(ampm[3])) h += 12;
    return `${String(h).padStart(2, '0')}:${ampm[2] ?? '00'}`;
  }
  const h24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  return h24 ? `${h24[1].padStart(2, '0')}:${h24[2]}` : undefined;
}
