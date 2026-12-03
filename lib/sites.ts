import { SITE } from './config';
import { HUBS } from './hub';
import { VENUES } from './venue';
import type { SiteId } from './types';

export interface SiteConfig {
  id: SiteId;
  name: string;
  /** Tab label */
  tab: string;
  /** Dashboard route */
  path: string;
  url: string;
  /** Storage key prefix — festive keeps the original un-prefixed keys */
  prefix: string;
  /** New events that pass every check join the baseline by themselves (weekly listings) */
  autoAcceptNew: boolean;
  /** Dashboard heading (two lines) */
  heading: [string, string];
}

export const SITES: Record<SiteId, SiteConfig> = {
  festive: {
    id: 'festive',
    name: 'Festive site',
    tab: 'Festive',
    path: '/',
    url: SITE,
    prefix: '',
    autoAcceptNew: false,
    heading: ['Festive site monitor', 'for FIVE Hotels & Resorts in Dubai'],
  },
  penthouse: {
    id: 'penthouse',
    name: 'The Penthouse',
    tab: 'The Penthouse',
    path: '/penthouse',
    url: VENUES.penthouse.site + VENUES.penthouse.listingPath,
    prefix: 'penthouse:',
    autoAcceptNew: true,
    heading: ['The Penthouse events', 'booking & checkout checks'],
  },
  bohemia: {
    id: 'bohemia',
    name: 'Bohemia',
    tab: 'Bohemia',
    path: '/bohemia',
    url: VENUES.bohemia.site + VENUES.bohemia.listingPath,
    prefix: 'bohemia:',
    autoAcceptNew: true,
    heading: ['Bohemia Beach Club events', 'booking & checkout checks'],
  },
  playapacha: {
    id: 'playapacha',
    name: 'Playa Pacha',
    tab: 'Playa Pacha',
    path: '/playa-pacha',
    url: VENUES.playapacha.site + VENUES.playapacha.listingPath,
    prefix: 'playapacha:',
    autoAcceptNew: true,
    heading: ['Playa Pacha events', 'booking & checkout checks'],
  },
  fivepalm: {
    id: 'fivepalm',
    name: 'FIVE Palm Jumeirah',
    tab: 'FIVE Palm',
    path: '/five-palm',
    url: HUBS.fivepalm.url,
    prefix: 'fivepalm:',
    autoAcceptNew: true,
    heading: ['FIVE Palm Jumeirah events', 'where every card sends people'],
  },
};

export const SITE_IDS = Object.keys(SITES) as SiteId[];

export function siteFrom(v: string | null | undefined): SiteConfig {
  return SITES[(v ?? 'festive') as SiteId] ?? SITES.festive;
}
