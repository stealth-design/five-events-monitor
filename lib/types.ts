export type LinkStatus = 'ok' | 'broken' | 'error' | 'blocked';

export interface LinkResult {
  url: string;
  status: LinkStatus;
  code: number;
  finalUrl?: string;
  checkedAt: string;
}

/** A check that failed on an event (e.g. a booking button opening another event). */
export interface Problem {
  /** Stable id, so the same problem isn't re-reported every audit */
  id: string;
  severity: Severity;
  title: string;
  message: string;
  url?: string;
}

/** What one site says about an event — compared across sites by the "Across sites" check. */
export interface SiteDetails {
  name: string;
  /** "2026-12-31" */
  iso?: string;
  /** Start time "20:00" */
  time?: string;
  /** "From" prices shown (AED) */
  prices?: number[];
  description?: string;
  seoTitle?: string;
  metaDescription?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  /** The page visitors reach (after redirects) */
  pageUrl?: string;
  /** Where BOOK NOW lands (after redirects) */
  bookUrl?: string;
}

export interface EventRecord {
  /** WordPress slug of the experience page — stable id across audits */
  key: string;
  wpId?: number;
  title: string;
  venue: string;
  categories: string[];
  hotel: string;
  date: string;
  price: string;
  description: string;
  /** "Learn More" link (festive page) */
  url: string;
  /** Title link — sometimes an external venue site */
  titleUrl: string;
  /** The event's own page on the festive site (from WordPress) */
  pageUrl?: string;
  onHomepage: boolean;
  /** Published in the WordPress API (drafts are not listed there) */
  inApi: boolean;
  modified?: string;
  /** Where its checkout leads (Penthouse: ticketing event · date · Fourvenues code) */
  checkout?: string;
  /** Booking buttons on the event page */
  bookings?: string[];
  /** Every other link on the event page (menus, descriptions, footers) — checked for breakage */
  otherLinks?: string[];
  /** This site's facts and copy, for the cross-site comparison */
  details?: SiteDetails;
  /** Across sites: what each site says about this event */
  crossSites?: (SiteDetails & { site: SiteId; siteName: string })[];
  /** Failed checks — open issues until fixed or accepted */
  problems?: Problem[];
  /** Exists only to report a problem (e.g. "on sale with no page"); never part of the baseline */
  transient?: boolean;
  /** Page whose event is moved on each week — date/checkout changes are expected */
  rolling?: boolean;
}

export interface Snapshot {
  takenAt: string;
  events: Record<string, EventRecord>;
  links: Record<string, LinkResult>;
}

export type ChangeType =
  | 'event_added'
  | 'event_removed'
  | 'event_unpublished'
  | 'event_ended'
  | 'event_hidden'
  | 'event_shown'
  | 'field_changed'
  | 'wp_edited'
  | 'link_broken'
  | 'link_recovered'
  | 'check_failed'
  | 'check_passed';

export type Severity = 'critical' | 'warning' | 'info';

export interface Change {
  type: ChangeType;
  severity: Severity;
  eventKey?: string;
  title: string;
  detail: string;
  url?: string;
}

export interface RunRecord {
  id: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  trigger: 'manual' | 'scheduled';
  ok: boolean;
  error?: string;
  /** First run, or the run that (re)set the baseline */
  baseline: boolean;
  eventCount: number;
  linkCount: number;
  brokenLinks: number;
  blockedLinks: number;
  /** Changes since the previous audit (these trigger notifications) */
  changes: Change[];
  deviationCount: number;
  /** Ended events dropped from the baseline automatically in this run */
  autoAccepted?: number;
  notified: string[];
}

export interface Schedule {
  enabled: boolean;
  /** 'times' = daily at fixed Dubai times; 'interval' = every N minutes */
  mode: 'times' | 'interval';
  /** "HH:MM" in Dubai time */
  times: string[];
  intervalMinutes: number;
  nextRunAt?: string;
  updatedAt?: string;
}

export type SiteId = 'festive' | 'penthouse' | 'bohemia' | 'playapacha' | 'pachaicons' | 'paradiso' | 'teteatete' | 'gooseislandjvc' | 'gooseislandluxe' | 'soulstreet' | 'bling' | 'maidenshanghai' | 'mansion' | 'ronin' | 'fivepalm' | 'fiveluxe' | 'fivejvc' | 'cross';

export interface DashboardState {
  siteId: SiteId;
  siteName: string;
  /** All sites, for the tabs */
  sites: { id: SiteId; tab: string; path: string; group: 'festive' | 'hotel' | 'venue' | 'cross' }[];
  heading: [string, string];
  baseline: Snapshot | null;
  latest: Snapshot | null;
  deviations: Change[];
  runs: RunRecord[];
  schedule: Schedule;
  running: boolean;
  storage: 'redis' | 'file' | 'memory';
  notifiers: { slack: boolean; email: boolean; webhook: boolean };
  site: string;
}
