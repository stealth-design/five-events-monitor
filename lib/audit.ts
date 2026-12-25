import { LOCK_TTL_SECONDS, RUN_HISTORY } from './config';
import { hasEnded } from './dates';
import { diffSnapshots, renamedTo } from './diff';
import { siteWideProblems } from './sitechecks';
import { checkLinks, isBad } from './links';
import { notifierStatus, notify } from './notify';
import { collectCross } from './cross';
import { auditFestivePages } from './festive';
import { HUBS, collectHub, isHub } from './hub';
import { VENUES, collectVenue } from './venue';
import { PAGE_VENUES, collectPages, isPagesVenue } from './pages';
import { getSchedule } from './schedule';
import { seoProblems } from './seo';
import { collectEvents } from './scrape';
import { SITES, type SiteConfig } from './sites';
import { within } from './timeout';
import { acquireLock, getJSON, isLocked, releaseLock, setJSON, storageMode } from './store';
import type { DashboardState, EventRecord, LinkResult, RunRecord, SiteId, Snapshot } from './types';

export class AuditBusyError extends Error {
  constructor() {
    super('An audit is already running — try again in a minute.');
  }
}

/** Storage keys per site (festive keeps the original un-prefixed keys). */
const key = (site: SiteConfig, name: string) => site.prefix + name;
const LOCK = 'audit-lock';

function urlsFor(events: Iterable<EventRecord>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const e of events) {
    for (const u of [e.url, e.titleUrl, e.pageUrl]) {
      if (u && !seen.has(u.replace(/\/+$/, ''))) {
        seen.add(u.replace(/\/+$/, ''));
        out.push(u);
      }
    }
  }
  return out;
}

/** The "ideal" version of a snapshot: same events, but no failed checks. */
function ideal(s: Snapshot): Snapshot {
  const copy = structuredClone(s);
  for (const [k, e] of Object.entries(copy.events)) {
    if (e.transient) delete copy.events[k];
    else if (e.problems) e.problems = [];
  }
  // Broken links aren't part of the ideal either: they stay open issues until fixed.
  for (const [u, l] of Object.entries(copy.links)) if (isBad(l.status)) delete copy.links[u];
  return copy;
}

async function pushRun(site: SiteConfig, run: RunRecord) {
  const runs = (await getJSON<RunRecord[]>(key(site, 'runs'))) ?? [];
  runs.unshift(run);
  await setJSON(key(site, 'runs'), runs.slice(0, RUN_HISTORY));
}

/** Every site's own event pages also get the SEO / social-share checks (Across sites has its own). */
async function collect(site: SiteConfig): Promise<{ events: Record<string, EventRecord>; links: Record<string, LinkResult> }> {
  const got = await collectSite(site);
  if (site.id === 'cross') return got;
  for (const e of Object.values(got.events)) {
    if (e.transient) continue;
    const have = new Set((e.problems ?? []).map((p) => p.id));
    const seo = seoProblems(e).filter((p) => !have.has(p.id));
    if (seo.length) e.problems = [...(e.problems ?? []), ...seo];
  }
  return got;
}

async function collectSite(site: SiteConfig): Promise<{ events: Record<string, EventRecord>; links: Record<string, LinkResult> }> {
  if (site.id === 'cross') return collectCross();
  if (isHub(site.id)) return collectHub(HUBS[site.id]);
  if (isPagesVenue(site.id)) return collectPages(PAGE_VENUES[site.id]);
  if (site.id !== 'festive') return collectVenue(VENUES[site.id as keyof typeof VENUES]);
  const events = await collectEvents();
  // Cards vs their event pages (and venue pages), plus every link on those pages.
  const links = await auditFestivePages(events);
  const rest = urlsFor(Object.values(events)).filter((u) => !links[u]);
  if (rest.length) Object.assign(links, await checkLinks(rest));
  return { events, links };
}

export async function runAudit(siteId: SiteId, trigger: RunRecord['trigger']): Promise<RunRecord> {
  const site = SITES[siteId];
  if (!(await acquireLock(key(site, LOCK), LOCK_TTL_SECONDS))) throw new AuditBusyError();
  const started = Date.now();
  const base = {
    id: `${started.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    startedAt: new Date(started).toISOString(),
    trigger,
  };

  try {
    const [baseline, previous] = await Promise.all([
      getJSON<Snapshot>(key(site, 'baseline')),
      getJSON<Snapshot>(key(site, 'latest')),
    ]);
    const now = new Date();
    const prior = [...Object.values(baseline?.events ?? {}), ...Object.values(previous?.events ?? {})];
    // One site can never stall the others (or a comparison): give up after 3 minutes.
    const { events, links } = await within(
      180_000,
      () => collect(site),
      () => {
        throw new Error(`${site.name} audit took longer than 3 minutes and was stopped`);
      },
      '', // no "slow" warnings for whole audits — only for single requests
    );
    // Copied descriptions and reused share images across this site's events.
    if (site.id !== 'cross') siteWideProblems(events);
    // Re-check pages of events that disappeared, to tell "draft/deleted" (404) from "just unlisted".
    const missing = prior.filter((e) => !events[e.key] && !links[e.pageUrl ?? e.url]);
    if (missing.length) Object.assign(links, await checkLinks([...new Set(missing.map((e) => e.pageUrl ?? e.url))]));
    const snapshot: Snapshot = { takenAt: new Date().toISOString(), events, links };

    // Baseline = the site as it is now, minus failed checks (those stay open until fixed or accepted).
    const isBaseline = !baseline;
    const ref = baseline ?? ideal(snapshot);
    let baselineChanged = isBaseline;

    // Events that came down after their date are expected: drop them from the baseline.
    let autoAccepted = 0;
    for (const [k, e] of Object.entries(ref.events)) {
      if (!events[k] && hasEnded(e, now)) {
        delete ref.events[k];
        autoAccepted++;
        baselineChanged = true;
      }
    }
    const autoAdded = new Set<string>();
    // "Across sites" rows only exist to carry their checks: a row that appears (an event newly shared, or the
    // sites list grew) or goes (no longer shared) updates the baseline by itself; its failed checks stay open.
    if (site.id === 'cross' && !isBaseline) {
      for (const k of Object.keys(ref.events)) if (!events[k]) delete ref.events[k];
      for (const [k, e] of Object.entries(events)) {
        if (ref.events[k]) continue;
        ref.events[k] = { ...e, problems: [] };
        autoAdded.add(k);
      }
      baselineChanged = true;
    }
    // Weekly listings: new events that pass every check join the baseline on their own.
    if (site.autoAcceptNew && !isBaseline) {
      for (const [k, e] of Object.entries(events)) {
        if (ref.events[k] || e.problems?.length) continue;
        ref.events[k] = e;
        for (const u of urlsFor([e])) if (links[u]) ref.links[u] = links[u];
        autoAdded.add(k);
        baselineChanged = true;
      }
    }
    // Renamed events (same page, new name/key): the old entry leaves the baseline; the new one is already in it
    // (accepted automatically above) or comes with its own failed checks.
    for (const [k, e] of Object.entries(ref.events)) {
      const r = renamedTo(e, k, snapshot, ref);
      if (r && (ref.events[r.key] || site.autoAcceptNew)) {
        if (!ref.events[r.key] && !r.problems?.length) ref.events[r.key] = r;
        delete ref.events[k];
        baselineChanged = true;
      }
    }
    if (baselineChanged) await setJSON(key(site, 'baseline'), ref);

    const changes = previous ? diffSnapshots(previous, snapshot, { now }) : [];
    const deviations = diffSnapshots(ref, snapshot, { wpEdits: false, fixes: false, now });
    await setJSON(key(site, 'latest'), snapshot);

    // Expected housekeeping is shown on the dashboard but never alerted on.
    const alertable = changes.filter(
      (c) =>
        c.type !== 'event_ended' &&
        !(c.type === 'event_added' && c.eventKey && autoAdded.has(c.eventKey)) &&
        !(site.id === 'cross' && (c.type === 'event_added' || c.type === 'event_removed' || c.type === 'event_unpublished')),
    );
    // First audit of a site: alert on the failed checks it found (there's no "previous" to diff against).
    const firstAlerts = isBaseline ? deviations : [];

    const statuses = Object.values(links);
    const run: RunRecord = {
      ...base,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      ok: true,
      baseline: isBaseline,
      eventCount: Object.keys(events).length,
      linkCount: statuses.length,
      brokenLinks: statuses.filter((l) => isBad(l.status)).length,
      blockedLinks: statuses.filter((l) => l.status === 'blocked').length,
      changes: isBaseline ? deviations : changes,
      deviationCount: deviations.length,
      autoAccepted: autoAccepted + autoAdded.size,
      notified: [],
    };
    const toSend = isBaseline ? firstAlerts : alertable;
    if (toSend.length) run.notified = await notify(run, toSend, site.name);
    await pushRun(site, run);
    return run;
  } catch (err) {
    const runs = (await getJSON<RunRecord[]>(key(site, 'runs'))) ?? [];
    const run: RunRecord = {
      ...base,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - started,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      baseline: false,
      eventCount: 0,
      linkCount: 0,
      brokenLinks: 0,
      blockedLinks: 0,
      changes: [],
      deviationCount: 0,
      notified: [],
    };
    // Only alert on the first failure in a row, not every tick.
    if (runs[0]?.ok !== false) run.notified = await notify(run, [], site.name);
    await pushRun(site, run);
    return run;
  } finally {
    await releaseLock(key(site, LOCK));
  }
}

/**
 * Accepts the current state of one event into the baseline (its open issues clear):
 * a new event becomes expected, a removed one is forgotten, edits/links/failed checks are taken as-is.
 */
export async function acceptEvent(siteId: SiteId, eventKey: string): Promise<void> {
  const site = SITES[siteId];
  const [baseline, latest] = await Promise.all([getJSON<Snapshot>(key(site, 'baseline')), getJSON<Snapshot>(key(site, 'latest'))]);
  if (!baseline || !latest) throw new Error('Run an audit first.');
  const before = baseline.events[eventKey];
  const now = latest.events[eventKey];
  if (!before && !now) throw new Error('Unknown event.');

  if (now) baseline.events[eventKey] = now;
  else delete baseline.events[eventKey];
  for (const u of [before?.url, before?.titleUrl, before?.pageUrl, now?.url, now?.titleUrl, now?.pageUrl]) {
    if (!u) continue;
    if (latest.links[u]) baseline.links[u] = latest.links[u];
    else delete baseline.links[u];
  }
  await setJSON(key(site, 'baseline'), baseline);
}

/** Makes the most recent audit the new "ideal" reference (including any accepted failed checks). */
export async function acceptLatestAsBaseline(siteId: SiteId): Promise<Snapshot> {
  const site = SITES[siteId];
  const latest = await getJSON<Snapshot>(key(site, 'latest'));
  if (!latest) throw new Error('Run an audit first.');
  await setJSON(key(site, 'baseline'), latest);
  return latest;
}

export async function getDashboardState(siteId: SiteId): Promise<DashboardState> {
  const site = SITES[siteId];
  const [baseline, latest, runs, schedule, running] = await Promise.all([
    getJSON<Snapshot>(key(site, 'baseline')),
    getJSON<Snapshot>(key(site, 'latest')),
    getJSON<RunRecord[]>(key(site, 'runs')),
    getSchedule(),
    isLocked(key(site, LOCK)),
  ]);
  return {
    siteId,
    siteName: site.name,
    sites: Object.values(SITES).map((s) => ({ id: s.id, tab: s.tab, path: s.path, group: s.group })),
    heading: site.heading,
    baseline,
    latest,
    deviations: baseline && latest ? diffSnapshots(baseline, latest, { wpEdits: false, fixes: false }) : [],
    runs: runs ?? [],
    schedule,
    running,
    storage: storageMode(),
    notifiers: notifierStatus(),
    site: site.url,
  };
}

/**
 * "Compare across sites": audit every site afresh (all at once), then compare them — so the comparison
 * reflects what's live right now, not each site's last scheduled audit.
 * A site already being audited (e.g. by the schedule) is waited for, since its result will be just as fresh.
 */
export async function compareAcrossSites(): Promise<{
  sites: { id: SiteId; name: string; ok: boolean; error?: string; durationMs?: number; finishedAt?: string }[];
  cross: RunRecord;
}> {
  const ids = (Object.keys(SITES) as SiteId[]).filter((s) => s !== 'cross');
  const sites = await Promise.all(
    ids.map(async (id) => {
      try {
        const r = await runAudit(id, 'manual');
        return { id, name: SITES[id].name, ok: r.ok, error: r.error, durationMs: r.durationMs, finishedAt: r.finishedAt };
      } catch (err) {
        if (!(err instanceof AuditBusyError)) return { id, name: SITES[id].name, ok: false, error: err instanceof Error ? err.message : String(err) };
        // Already running: wait for it to finish (up to ~4 minutes).
        for (let i = 0; i < 120 && (await isLocked(key(SITES[id], LOCK))); i++) await new Promise((r) => setTimeout(r, 2000));
        const last = ((await getJSON<RunRecord[]>(key(SITES[id], 'runs'))) ?? [])[0];
        return { id, name: SITES[id].name, ok: !!last?.ok, error: last?.error, durationMs: last?.durationMs, finishedAt: last?.finishedAt };
      }
    }),
  );
  const cross = await runAudit('cross', 'manual');
  return { sites, cross };
}
