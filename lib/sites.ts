import { SITE } from './config';
import { PENTHOUSE_SITE } from './penthouse';
import type { SiteId } from './types';

export interface SiteConfig {
  id: SiteId;
  name: string;
  /** Dashboard route */
  path: string;
  url: string;
  /** Storage key prefix — festive keeps the original un-prefixed keys */
  prefix: string;
  /** New events that pass every check join the baseline by themselves (weekly listings) */
  autoAcceptNew: boolean;
}

export const SITES: Record<SiteId, SiteConfig> = {
  festive: { id: 'festive', name: 'Festive site', path: '/', url: SITE, prefix: '', autoAcceptNew: false },
  penthouse: { id: 'penthouse', name: 'The Penthouse', path: '/penthouse', url: `${PENTHOUSE_SITE}/dubai/events`, prefix: 'penthouse:', autoAcceptNew: true },
};

export const SITE_IDS = Object.keys(SITES) as SiteId[];

export function siteFrom(v: string | null | undefined): SiteConfig {
  return SITES[(v ?? 'festive') as SiteId] ?? SITES.festive;
}
