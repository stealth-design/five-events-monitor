import { SITE } from './config';
import { HUBS } from './hub';
import { PAGE_VENUES } from './pages';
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
  /** Tab group: the hotels' own sites vs the venues' sites */
  group: 'festive' | 'hotel' | 'venue' | 'cross';
}

export const SITES: Record<SiteId, SiteConfig> = {
  festive: {
    id: 'festive',
    group: 'festive',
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
    group: 'venue',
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
    group: 'venue',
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
    group: 'venue',
    name: 'Playa Pacha',
    tab: 'Playa Pacha',
    path: '/playa-pacha',
    url: VENUES.playapacha.site + VENUES.playapacha.listingPath,
    prefix: 'playapacha:',
    autoAcceptNew: true,
    heading: ['Playa Pacha events', 'booking & checkout checks'],
  },
  pachaicons: {
    id: 'pachaicons',
    group: 'venue',
    name: 'Pacha ICONS',
    tab: 'Pacha ICONS',
    path: '/pacha-icons',
    url: VENUES.pachaicons.site + VENUES.pachaicons.listingPath,
    prefix: 'pachaicons:',
    autoAcceptNew: true,
    heading: ['Pacha ICONS events', 'booking & checkout checks'],
  },
  paradiso: {
    id: 'paradiso',
    group: 'venue',
    name: 'Paradiso',
    tab: 'Paradiso',
    path: '/paradiso',
    url: PAGE_VENUES.paradiso.listing,
    prefix: 'paradiso:',
    autoAcceptNew: true,
    heading: ['Paradiso events', 'pages, dates & bookings'],
  },
  teteatete: {
    id: 'teteatete',
    group: 'venue',
    name: 'Tête-à-Tête',
    tab: 'Tête-à-Tête',
    path: '/tete-a-tete',
    url: PAGE_VENUES.teteatete.listing,
    prefix: 'teteatete:',
    autoAcceptNew: true,
    heading: ['Tête-à-Tête events', 'pages, dates & bookings'],
  },
  gooseislandjvc: {
    id: 'gooseislandjvc',
    group: 'venue',
    name: 'Goose Island JVC',
    tab: 'Goose Island JVC',
    path: '/goose-island-jvc',
    url: PAGE_VENUES.gooseislandjvc.listing,
    prefix: 'gooseislandjvc:',
    autoAcceptNew: true,
    heading: ['Goose Island JVC events', 'pages, dates & bookings'],
  },
  gooseislandluxe: {
    id: 'gooseislandluxe',
    group: 'venue',
    name: 'Goose Island JBR',
    tab: 'Goose Island JBR',
    path: '/goose-island-jbr',
    url: PAGE_VENUES.gooseislandluxe.listing,
    prefix: 'gooseislandluxe:',
    autoAcceptNew: true,
    heading: ['Goose Island JBR events', 'pages, dates & bookings'],
  },
  soulstreet: {
    id: 'soulstreet',
    group: 'venue',
    name: 'Soul Street',
    tab: 'Soul Street',
    path: '/soul-street',
    url: PAGE_VENUES.soulstreet.listing,
    prefix: 'soulstreet:',
    autoAcceptNew: true,
    heading: ['Soul Street events', 'pages, dates & bookings'],
  },
  bling: {
    id: 'bling',
    group: 'venue',
    name: 'BLING',
    tab: 'BLING',
    path: '/bling',
    url: PAGE_VENUES.bling.listing,
    prefix: 'bling:',
    autoAcceptNew: true,
    heading: ['BLING events', 'pages, dates & bookings'],
  },
  maidenshanghai: {
    id: 'maidenshanghai',
    group: 'venue',
    name: 'Maiden Shanghai',
    tab: 'Maiden Shanghai',
    path: '/maiden-shanghai',
    url: PAGE_VENUES.maidenshanghai.listing,
    prefix: 'maidenshanghai:',
    autoAcceptNew: true,
    heading: ['Maiden Shanghai events', 'pages, dates & bookings'],
  },
  mansion: {
    id: 'mansion',
    group: 'venue',
    name: 'The Mansion',
    tab: 'The Mansion',
    path: '/mansion',
    url: PAGE_VENUES.mansion.listing,
    prefix: 'mansion:',
    autoAcceptNew: true,
    heading: ['The Mansion events', 'pages, dates & bookings'],
  },
  ronin: {
    id: 'ronin',
    group: 'venue',
    name: 'Ronin',
    tab: 'Ronin',
    path: '/ronin',
    url: PAGE_VENUES.ronin.listing,
    prefix: 'ronin:',
    autoAcceptNew: true,
    heading: ['Ronin events', 'pages, dates & bookings'],
  },
  fivepalm: {
    id: 'fivepalm',
    group: 'hotel',
    name: 'FIVE Palm Jumeirah',
    tab: 'FIVE Palm',
    path: '/five-palm',
    url: HUBS.fivepalm.url,
    prefix: 'fivepalm:',
    autoAcceptNew: true,
    heading: ['FIVE Palm Jumeirah events', 'where every card sends people'],
  },
  fiveluxe: {
    id: 'fiveluxe',
    group: 'hotel',
    name: 'FIVE LUXE JBR',
    tab: 'FIVE LUXE',
    path: '/five-luxe',
    url: HUBS.fiveluxe.url,
    prefix: 'fiveluxe:',
    autoAcceptNew: true,
    heading: ['FIVE LUXE JBR events', 'where every card sends people'],
  },
  fivejvc: {
    id: 'fivejvc',
    group: 'hotel',
    name: 'FIVE Jumeirah Village',
    tab: 'FIVE JVC',
    path: '/five-jvc',
    url: HUBS.fivejvc.url,
    prefix: 'fivejvc:',
    autoAcceptNew: true,
    heading: ['FIVE Jumeirah Village events', 'where every card sends people'],
  },
  cross: {
    id: 'cross',
    group: 'cross',
    name: 'Across sites',
    tab: 'Across sites',
    path: '/across-sites',
    url: '',
    prefix: 'cross:',
    autoAcceptNew: true,
    heading: ['The same event, everywhere', 'name, date, price, copy & SEO across sites'],
  },
};

export const SITE_IDS = Object.keys(SITES) as SiteId[];

export function siteFrom(v: string | null | undefined): SiteConfig {
  return SITES[(v ?? 'festive') as SiteId] ?? SITES.festive;
}
