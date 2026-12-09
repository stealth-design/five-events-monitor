'use client';

import MastNav from './MastNav';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CATEGORY_LABELS, HOTEL_LABELS, SCHEDULE_OPTIONS, catLabel, hotelLabel } from '@/lib/config';
import type { Change, DashboardState, EventRecord, LinkResult, RunRecord, Schedule } from '@/lib/types';

const TZ = 'Asia/Dubai';

function fmtTime(iso?: string) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', { timeZone: TZ, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function fmtClock(iso?: string) {
  if (!iso) return '—';
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
}

function ago(iso?: string) {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 0) {
    const f = -s;
    if (f < 60) return `in ${f}s`;
    if (f < 3600) return `in ${Math.round(f / 60)} min`;
    return `in ${Math.round(f / 3600)} h`;
  }
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const dur = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

function scheduleText(s: Schedule) {
  if (s.mode === 'interval') return SCHEDULE_OPTIONS.find((o) => o.minutes === s.intervalMinutes)?.label ?? 'On';
  const t = [...s.times].sort();
  return `Daily ${t.length > 1 ? t.slice(0, -1).join(', ') + ' & ' + t[t.length - 1] : t[0]}`;
}

const TYPE_LABEL: Record<Change['type'], string> = {
  event_added: 'New event',
  event_removed: 'Removed',
  event_unpublished: 'Draft / deleted',
  event_ended: 'Ended',
  event_hidden: 'Hidden',
  event_shown: 'Shown',
  field_changed: 'Edited',
  wp_edited: 'WP edit',
  link_broken: 'Broken link',
  link_recovered: 'Link fixed',
  check_failed: 'Check failed',
  check_passed: 'Fixed',
};

const Play = () => (
  <svg className="play" viewBox="0 0 10 12" aria-hidden>
    <path d="M0 0 10 6 0 12z" fill="currentColor" />
  </svg>
);

function StatusFlag({ link }: { link?: LinkResult }) {
  if (!link) return <span className="flag flag-unknown">Not checked</span>;
  if (link.status === 'ok') return <span className="flag flag-ok">● Live</span>;
  if (link.status === 'blocked') return <span className="flag flag-warn" title={`Firewall returned ${link.code}`}>● Unverified</span>;
  return <span className="flag flag-bad">● Broken {link.code || ''}</span>;
}

/** "Festive: “…”" lines → side-by-side comparison, one column per site (site name underlined). */
function ChangeDetail({ detail }: { detail: string }) {
  const lines = detail.split('\n').filter(Boolean);
  const parsed = lines.map((l) => /^([A-Za-z][A-Za-z /]{1,40}):\s+(.*)$/.exec(l));
  if (lines.length > 1 && parsed.every((m) => m && !/^https?$/i.test(m[1]))) {
    return (
      <div className="change-detail cmp-cols" style={{ gridTemplateColumns: `repeat(${lines.length}, minmax(0, 1fr))` }}>
        {parsed.map((m, i) => (
          <div key={i} className="cmp-col">
            <div className="cmp-site">{m![1]}</div>
            <div>{m![2]}</div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="change-detail">
      {lines.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
    </div>
  );
}

function ChangeList({
  changes,
  empty,
  onAccept,
  accepting,
}: {
  changes: Change[];
  empty: string;
  onAccept?: (c: Change) => void;
  accepting?: string | null;
}) {
  if (!changes.length) return <p className="empty">{empty}</p>;
  return (
    <ul className="changes">
      {changes.map((c, i) => (
        <li key={i} className="change">
          <span className={`badge badge-${c.severity}`}>{TYPE_LABEL[c.type]}</span>
          <div className="change-body">
            <div className="change-title">{c.title}</div>
            <ChangeDetail detail={c.detail} />
            {c.url && (
              <a className="change-url" href={c.url} target="_blank" rel="noreferrer">
                {c.url.replace(/^https?:\/\//, '')}
              </a>
            )}
          </div>
          {onAccept && c.eventKey && (
            <button
              className="btn btn-outline btn-sm accept-btn"
              onClick={() => onAccept(c)}
              disabled={accepting === c.eventKey}
              title="This change is expected: make it part of the baseline"
            >
              {accepting === c.eventKey ? 'Accepting…' : '✓ Accept'}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** What a row knows about its checks: open issues (this audit vs. the baseline) and failed checks accepted. */
interface RowIssues {
  devs: Change[];
  accepted: Set<string>;
}
const NO_ISSUES: RowIssues = { devs: [], accepted: new Set() };
/** Failed checks still to deal with: the ones not accepted into the baseline. */
const openProblems = (e: EventRecord, r: RowIssues) => (e.problems ?? []).filter((p) => !r.accepted.has(p.id));

function ExpandBtn({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <button className="expand-btn" onClick={onClick} aria-expanded={open} aria-label={open ? 'Hide checks' : 'Show checks'} title={open ? 'Hide checks' : 'Show checks'}>
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden>
        <path d="M3 1.5 6.5 5 3 8.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    </button>
  );
}

/** Everything checked on one event: open issues with their full description, then accepted ones, or "No issues". */
function IssueList({ e, r }: { e: EventRecord; r: RowIssues }) {
  const accepted = (e.problems ?? []).filter((p) => r.accepted.has(p.id));
  if (!r.devs.length && !accepted.length) return <p className="issues-none">✓ No issues</p>;
  return (
    <ul className="issues">
      {r.devs.map((c, i) => (
        <li key={`d${i}`}>
          <span className={`badge badge-${c.severity}`}>{TYPE_LABEL[c.type]}</span>
          <div>
            <b>{c.title}</b>
            <ChangeDetail detail={c.detail} />
            {c.url && (
              <a href={c.url} target="_blank" rel="noreferrer">
                {c.url.replace(/^https?:\/\//, '')}
              </a>
            )}
          </div>
        </li>
      ))}
      {accepted.map((p) => (
        <li key={p.id} className="issue-accepted">
          <span className="badge badge-accepted">✓ Accepted</span>
          <div>
            <b>{p.title}</b>
            <p>{p.message}</p>
            {p.url && (
              <a href={p.url} target="_blank" rel="noreferrer">
                {p.url.replace(/^https?:\/\//, '')}
              </a>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function IssueRow({ e, r, colSpan }: { e: EventRecord; r: RowIssues; colSpan: number }) {
  return (
    <tr className="cross-detail">
      <td colSpan={colSpan}>
        <IssueList e={e} r={r} />
      </td>
    </tr>
  );
}

function EventRow({ e, link, issue, r = NO_ISSUES }: { e: EventRecord; link?: LinkResult; issue: boolean; r?: RowIssues }) {
  const [open, setOpen] = useState(false);
  return (
    <>
    <tr className={issue ? 'row-issue' : ''}>
      <td>
        <StatusFlag link={link} />
      </td>
      <td>
        <div className="ev-title">
          <ExpandBtn open={open} onClick={() => setOpen(!open)} />
          <a href={e.url} target="_blank" rel="noreferrer" className="ev-name">
            {e.title}
          </a>
        </div>
        <div className="ev-sub">
          {e.venue && <span>{e.venue}</span>}
          {issue && <span className="tag tag-bad">Issue</span>}
          {!e.onHomepage && <span className="tag tag-warn">Not on homepage</span>}
          {e.onHomepage && !e.inApi && <span className="tag">Not in WordPress API</span>}
        </div>
      </td>
      <td>{e.categories.map(catLabel).join(', ') || '—'}</td>
      <td>{hotelLabel(e.hotel)}</td>
      <td className="nowrap">{e.date || '—'}</td>
      <td className="num nowrap">{e.price.replace(/^From\s*/i, '') || '—'}</td>
    </tr>
    {open && <IssueRow e={e} r={r} colSpan={6} />}
    </>
  );
}

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** "WED 02 DEC 2026" → sortable number */
function dateKey(d: string): number {
  const m = /(\d{1,2})\s+([A-Z]{3})\s+(\d{4})/.exec(d);
  return m ? Number(m[3]) * 10000 + (MON.indexOf(m[2]) + 1) * 100 + Number(m[1]) : 99999999;
}

const FIELDS: { label: string; pick: (d: NonNullable<EventRecord['crossSites']>[number]) => string | undefined }[] = [
  { label: 'Name', pick: (d) => d.name },
  { label: 'Date', pick: (d) => d.iso },
  { label: 'Start time', pick: (d) => d.time },
  { label: 'Price (AED)', pick: (d) => (d.prices?.length ? d.prices.map((p) => p.toLocaleString('en-US')).join(' / ') : undefined) },
  { label: 'Description', pick: (d) => d.description },
  { label: 'SEO title', pick: (d) => d.seoTitle },
  { label: 'Meta description', pick: (d) => d.metaDescription },
  { label: 'Share title', pick: (d) => d.ogTitle },
  { label: 'Share description', pick: (d) => d.ogDescription },
  { label: 'Share image', pick: (d) => d.ogImage },
  { label: 'Page', pick: (d) => d.pageUrl },
  { label: 'BOOK NOW', pick: (d) => d.bookUrl },
];
const squash = (v?: string) => (v ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Across sites: one shared event, expandable into a field-by-field comparison. */
function CrossRow({ e, issue, r = NO_ISSUES }: { e: EventRecord; issue: boolean; r?: RowIssues }) {
  const [open, setOpen] = useState(false);
  const sites = e.crossSites ?? [];
  return (
    <>
      <tr className={issue ? 'row-issue' : ''}>
        <td>
          <button className="link-btn" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? '▾ Hide' : '▸ Compare'}
          </button>
        </td>
        <td>
          <span className="ev-name">{e.title}</span>
          <div className="ev-sub">
            {openProblems(e, r).map((p) => (
              <span key={p.id} className={`tag ${p.severity === 'critical' ? 'tag-bad' : 'tag-warn'}`} title={p.message}>
                {p.title}
              </span>
            ))}
            {!openProblems(e, r).length && <span className="tag tag-ok">Consistent</span>}
          </div>
        </td>
        <td className="nowrap">{e.date || '—'}</td>
        <td className="ev-sub-cell">{sites.map((x) => x.siteName).join(' · ')}</td>
      </tr>
      {open && (
        <tr className="cross-detail">
          <td colSpan={4}>
            <IssueList e={e} r={r} />
            <div className="table-wrap">
              <table className="cmp-table">
                <thead>
                  <tr>
                    <th />
                    {sites.map((x) => (
                      <th key={x.site}>{x.siteName}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {FIELDS.map((f) => {
                    const vals = sites.map((x) => f.pick(x));
                    if (vals.every((v) => !v)) return null;
                    const present = vals.filter(Boolean).map(squash);
                    const same = present.every((v) => v === present[0]);
                    return (
                      <tr key={f.label} className={same ? '' : 'cmp-diff'}>
                        <th>
                          {f.label}
                          {!same && <span className="tag tag-warn">differs</span>}
                        </th>
                        {vals.map((v, i) => (
                          <td key={i}>
                            {!v ? (
                              <span className="muted">—</span>
                            ) : /^https?:\/\//.test(v) && f.label === 'Share image' ? (
                              <a href={v} target="_blank" rel="noreferrer">
                                <img className="cmp-img" src={v} alt="" loading="lazy" />
                              </a>
                            ) : /^https?:\/\//.test(v) ? (
                              <a href={v} target="_blank" rel="noreferrer">
                                {v.replace(/^https?:\/\/(www\.)?/, '')}
                              </a>
                            ) : (
                              v
                            )}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function PenthouseRow({ e, link, issue, r = NO_ISSUES }: { e: EventRecord; link?: LinkResult; issue: boolean; r?: RowIssues }) {
  const [checkoutName, checkoutDate, code] = (e.checkout ?? '').split(' · ');
  const [open, setOpen] = useState(false);
  return (
    <>
    <tr className={issue ? 'row-issue' : ''}>
      <td>
        <StatusFlag link={link} />
      </td>
      <td>
        <div className="ev-title">
          <ExpandBtn open={open} onClick={() => setOpen(!open)} />
          <a href={e.url} target="_blank" rel="noreferrer" className="ev-name">
            {e.title}
          </a>
        </div>
        <div className="ev-sub">
          {issue && !openProblems(e, r).length && <span className="tag tag-bad">Issue</span>}
          {openProblems(e, r).map((p) => (
            <span key={p.id} className={`tag ${p.severity === 'critical' ? 'tag-bad' : 'tag-warn'}`} title={p.message}>
              {p.title}
            </span>
          ))}
          {!e.onHomepage && <span className="tag tag-warn">No page on website</span>}
        </div>
      </td>
      <td className="nowrap">{e.date || '—'}</td>
      <td>
        {checkoutName ? (
          <>
            {checkoutName}
            <div className="ev-sub">{[checkoutDate, code].filter(Boolean).join(' · ')}</div>
          </>
        ) : (
          <span className="muted">No checkout</span>
        )}
      </td>
      <td className="ev-sub-cell">{(e.bookings ?? []).join(' · ') || '—'}</td>
    </tr>
    {open && <IssueRow e={e} r={r} colSpan={5} />}
    </>
  );
}

type SiteProgress = { status: 'waiting' | 'auditing' | 'done' | 'failed'; seconds?: number; note?: string };

/** Across sites: re-audit every site, then compare — with live progress per site. */
function CompareDialog({ state, onClose, onDone }: { state: DashboardState; onClose: () => void; onDone: () => void }) {
  const sites = state.sites.filter((s) => s.id !== 'cross');
  const [phase, setPhase] = useState<'confirm' | 'running' | 'done' | 'error'>('confirm');
  const [progress, setProgress] = useState<Record<string, SiteProgress>>({});
  const [result, setResult] = useState<{ events: number; issues: number; changes: number } | null>(null);
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);

  async function start() {
    setPhase('running');
    const t0 = Date.now();
    setProgress(Object.fromEntries(sites.map((s) => [s.id, { status: 'waiting' }])));
    const tick = setInterval(() => setElapsed(Date.now() - t0), 1000);
    // Live progress: each site's own state (running, or a run that finished after we started).
    const poll = setInterval(async () => {
      const next: Record<string, SiteProgress> = {};
      await Promise.all(
        sites.map(async (s) => {
          try {
            const r = await fetch(`/api/state?site=${s.id}`, { cache: 'no-store' });
            const x = (await r.json()) as DashboardState;
            const last = x.runs[0];
            if (last && Date.parse(last.finishedAt) >= t0 - 1000) next[s.id] = { status: last.ok ? 'done' : 'failed', seconds: Math.round(last.durationMs / 1000), note: last.error };
            else next[s.id] = { status: x.running ? 'auditing' : 'waiting' };
          } catch {
            /* keep previous */
          }
        }),
      );
      setProgress((p) => ({ ...p, ...next }));
    }, 2500);
    try {
      const r = await fetch('/api/compare', { method: 'POST' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setProgress(
        Object.fromEntries(
          (j.sites as { id: string; ok: boolean; error?: string; durationMs?: number }[]).map((x) => [
            x.id,
            { status: x.ok ? 'done' : 'failed', seconds: x.durationMs ? Math.round(x.durationMs / 1000) : undefined, note: x.error },
          ]),
        ),
      );
      setResult({ events: j.cross.eventCount, issues: j.cross.deviationCount, changes: j.cross.changes.length });
      setPhase('done');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    } finally {
      clearInterval(tick);
      clearInterval(poll);
    }
  }

  const label: Record<SiteProgress['status'], string> = { waiting: 'Waiting…', auditing: 'Auditing…', done: 'Audited', failed: 'Failed' };
  return (
    <div className="modal-backdrop" onClick={phase === 'running' ? undefined : onClose}>
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="cmp-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="cmp-title">Compare across sites</h2>
        {phase === 'confirm' && (
          <p className="muted">
            To compare what’s live right now, every site is audited again first — festive, the three hotels and every venue, all at
            once — and then compared. This takes about a minute.
          </p>
        )}
        {phase !== 'confirm' && (
          <ul className="cmp-progress">
            {sites.map((s) => {
              const p = progress[s.id] ?? { status: 'waiting' };
              return (
                <li key={s.id} className={`cmp-p-${p.status}`}>
                  <span className="cmp-p-icon" aria-hidden>
                    {p.status === 'done' ? '✓' : p.status === 'failed' ? '✕' : p.status === 'auditing' ? <span className="spinner" /> : '·'}
                  </span>
                  <span className="cmp-p-name">{s.tab}</span>
                  <span className="muted">
                    {label[p.status]}
                    {p.seconds !== undefined && ` · ${p.seconds}s`}
                    {p.note && ` · ${p.note}`}
                  </span>
                </li>
              );
            })}
            <li className={`cmp-p-${phase === 'done' ? 'done' : phase === 'error' ? 'failed' : 'waiting'}`}>
              <span className="cmp-p-icon" aria-hidden>
                {phase === 'done' ? '✓' : phase === 'error' ? '✕' : '·'}
              </span>
              <span className="cmp-p-name">Compare across sites</span>
              <span className="muted">{phase === 'done' ? 'Done' : phase === 'error' ? 'Failed' : 'After every site is audited'}</span>
            </li>
          </ul>
        )}
        {phase === 'running' && <p className="muted">Working… {Math.round(elapsed / 1000)}s</p>}
        {phase === 'done' && result && (
          <p className="cmp-result">
            <b>{result.events}</b> shared events compared · <b>{result.issues}</b> open issue{result.issues === 1 ? '' : 's'} ·{' '}
            <b>{result.changes}</b> new since the last comparison
          </p>
        )}
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          {phase === 'confirm' && (
            <>
              <button className="btn btn-outline" onClick={onClose}>
                Cancel
              </button>
              <button className="btn btn-dark" onClick={start}>
                Audit all sites &amp; compare <Play />
              </button>
            </>
          )}
          {phase === 'running' && (
            <button className="btn btn-dark" disabled>
              <span className="spinner" aria-hidden /> Comparing…
            </button>
          )}
          {(phase === 'done' || phase === 'error') && (
            <button className="btn btn-dark" onClick={onClose}>
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function ScheduleDialog({ state, onClose, onSaved }: { state: DashboardState; onClose: () => void; onSaved: (msg: string) => void }) {
  const [enabled, setEnabled] = useState(state.schedule.enabled);
  const [mode, setMode] = useState(state.schedule.mode);
  const [times, setTimes] = useState<string[]>(state.schedule.times);
  const [interval, setIntervalMin] = useState(state.schedule.intervalMinutes);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setSaving(true);
    setError('');
    try {
      const r = await fetch('/api/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled, mode, times: times.filter(Boolean), intervalMinutes: interval }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      onSaved(enabled ? `Audits scheduled: ${scheduleText(j)}` : 'Scheduled audits turned off');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="sched-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="sched-title">Schedule audits</h2>
        <p className="muted">Audit the festive site automatically and get notified whenever something changes.</p>

        <label className="switch-row">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>Run audits automatically (all sites)</span>
        </label>

        <fieldset className="field" disabled={!enabled}>
          <div className="tabbar" role="radiogroup">
            <button type="button" role="radio" aria-checked={mode === 'times'} className={mode === 'times' ? 'active' : ''} onClick={() => setMode('times')}>
              Daily at set times
            </button>
            <button type="button" role="radio" aria-checked={mode === 'interval'} className={mode === 'interval' ? 'active' : ''} onClick={() => setMode('interval')}>
              Repeat every…
            </button>
          </div>

          {mode === 'times' ? (
            <div className="times">
              {times.map((t, i) => (
                <div key={i} className="time-row">
                  <input type="time" value={t} aria-label={`Audit time ${i + 1}`} onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))} />
                  <span className="muted">Dubai time</span>
                  {times.length > 1 && (
                    <button type="button" className="icon-btn" aria-label="Remove time" onClick={() => setTimes(times.filter((_, j) => j !== i))}>
                      ✕
                    </button>
                  )}
                </div>
              ))}
              {times.length < 12 && (
                <button type="button" className="link-btn" onClick={() => setTimes([...times, '12:00'])}>
                  + Add a time
                </button>
              )}
            </div>
          ) : (
            <select className="select" value={interval} onChange={(e) => setIntervalMin(Number(e.target.value))}>
              {SCHEDULE_OPTIONS.map((o) => (
                <option key={o.minutes} value={o.minutes}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
        </fieldset>

        <div className="notif-status">
          <span className="muted">Notifications:</span>
          {(['slack', 'email', 'webhook'] as const).map((k) => (
            <span key={k} className={`tag ${state.notifiers[k] ? 'tag-ok' : ''}`}>
              {k === 'slack' ? 'Slack' : k === 'email' ? 'Email' : 'Webhook'} {state.notifiers[k] ? '✓' : '— not set up'}
            </span>
          ))}
        </div>

        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button className="btn btn-outline" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-dark" onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save schedule'} <Play />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Dashboard({ initial }: { initial: DashboardState }) {
  const [state, setState] = useState(initial);
  const [auditing, setAuditing] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [showSchedule, setShowSchedule] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [tab, setTab] = useState<'issues' | 'changes'>('issues');
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [cat, setCat] = useState('all');
  const [hotel, setHotel] = useState('all');
  const [query, setQuery] = useState('');
  const [issuesOnly, setIssuesOnly] = useState(false);
  /** Across sites: show events shared with one hotel's site */
  const [hotelSite, setHotelSite] = useState<'all' | 'fivepalm' | 'fiveluxe' | 'fivejvc'>('all');
  const [accepting, setAccepting] = useState<string | null>(null);
  const [, tick] = useState(0);

  const refresh = useCallback(async () => {
    const r = await fetch(`/api/state?site=${state.siteId}`, { cache: 'no-store' });
    if (r.ok) setState(await r.json());
  }, []);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!state.running || auditing) return;
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [state.running, auditing, refresh]);
  useEffect(() => {
    if (!auditing) return;
    const start = Date.now();
    const t = setInterval(() => setElapsed(Date.now() - start), 1000);
    return () => clearInterval(t);
  }, [auditing]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  async function runAudit() {
    setAuditing(true);
    setElapsed(0);
    try {
      const r = await fetch(`/api/audit?site=${state.siteId}`, { method: 'POST' });
      const j = (await r.json()) as { run?: RunRecord; error?: string };
      if (!r.ok || !j.run?.ok) throw new Error(j.run?.error || j.error || `HTTP ${r.status}`);
      const run = j.run;
      setToast({
        kind: 'ok',
        text: run.baseline
          ? `Baseline saved: ${run.eventCount} events and ${run.linkCount} links recorded as the ideal state.`
          : run.changes.length
            ? `Audit complete: ${run.changes.length} change${run.changes.length === 1 ? '' : 's'} found${run.notified.length ? `, sent to ${run.notified.join(', ')}` : ''}.`
            : 'Audit complete: no changes since the last audit.',
      });
      setSelectedRunId(null);
      setTab(run.changes.length ? 'changes' : 'issues');
    } catch (e) {
      setToast({ kind: 'err', text: `Audit failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setAuditing(false);
      refresh();
    }
  }

  async function acceptOne(c: Change) {
    if (!c.eventKey) return;
    setAccepting(c.eventKey);
    try {
      const r = await fetch(`/api/accept?site=${state.siteId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventKey: c.eventKey }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      setToast({ kind: 'ok', text: `Accepted: ${c.title.replace(/^[^:]+:\s*/, '')}` });
    } catch (e) {
      setToast({ kind: 'err', text: `Couldn’t accept: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setAccepting(null);
      refresh();
    }
  }

  async function acceptBaseline() {
    if (!confirm('Accept the site as it is now as the new ideal baseline? All open issues will be cleared.')) return;
    const r = await fetch(`/api/baseline?site=${state.siteId}`, { method: 'POST' });
    const j = await r.json();
    setToast(r.ok ? { kind: 'ok', text: 'Baseline updated to the latest audit.' } : { kind: 'err', text: j.error });
    refresh();
  }

  const latestRun = state.runs[0];
  const lastOk = state.runs.find((r) => r.ok);
  const selectedRun = state.runs.find((r) => r.id === selectedRunId) ?? lastOk;
  const events = useMemo(() => Object.values(state.latest?.events ?? {}), [state.latest]);
  const links = useMemo(() => state.latest?.links ?? {}, [state.latest]);
  const issueKeys = useMemo(() => new Set(state.deviations.map((d) => d.eventKey).filter(Boolean)), [state.deviations]);
  // Per event: its open issues, and the failed checks already accepted (the ones in the baseline).
  const rowIssues = useMemo(() => {
    const m = new Map<string, RowIssues>();
    const get = (k: string) => m.get(k) ?? (m.set(k, { devs: [], accepted: new Set() }), m.get(k)!);
    for (const d of state.deviations) if (d.eventKey) get(d.eventKey).devs.push(d);
    for (const [k, e] of Object.entries(state.baseline?.events ?? {})) for (const p of e.problems ?? []) get(k).accepted.add(p.id);
    return m;
  }, [state.deviations, state.baseline]);
  const allBroken = Object.values(links).filter((l) => l.status === 'broken' || l.status === 'error');
  // Broken links already accepted into the baseline are "known": still broken, but not open issues.
  const baseLinks = state.baseline?.links ?? {};
  const knownBroken = allBroken.filter((l) => ['broken', 'error'].includes(baseLinks[l.url]?.status ?? ''));
  const brokenLinks = allBroken.filter((l) => !knownBroken.includes(l));
  const blockedLinks = Object.values(links).filter((l) => l.status === 'blocked');
  const critical = state.deviations.filter((d) => d.severity === 'critical').length;
  const liveCount = events.filter((e) => e.onHomepage).length;
  const isAuditing = auditing || state.running;
  const scheduleLabel = state.schedule.enabled ? scheduleText(state.schedule) : 'Off';

  const hotels = useMemo(() => {
    const m: Record<string, number> = {};
    for (const e of events) if (e.onHomepage) m[e.hotel] = (m[e.hotel] ?? 0) + 1;
    return m;
  }, [events]);

  // Venue sites (Penthouse, Bohemia) share the booking-check layout.
  const isPenthouse = state.siteId !== 'festive';
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const order = Object.keys(CATEGORY_LABELS);
    const rank = (e: EventRecord) => {
      const i = order.indexOf(e.categories[0] ?? '');
      return i < 0 ? 99 : i;
    };
    return events
      .filter((e) => cat === 'all' || e.categories.includes(cat))
      .filter((e) => hotel === 'all' || e.hotel === hotel)
      .filter((e) => !issuesOnly || issueKeys.has(e.key) || ['broken', 'error'].includes(links[e.url]?.status ?? ''))
      .filter((e) => !q || `${e.title} ${e.venue} ${e.description}`.toLowerCase().includes(q))
      .filter((e) => hotelSite === 'all' || !!e.crossSites?.some((x) => x.site === hotelSite))
      .sort((a, b) =>
        isPenthouse ? dateKey(a.date) - dateKey(b.date) || a.title.localeCompare(b.title) : rank(a) - rank(b) || a.title.localeCompare(b.title),
      );
  }, [events, cat, hotel, query, issuesOnly, issueKeys, links, isPenthouse, hotelSite]);

  const eventsByKey = useMemo(() => new Map(events.map((e) => [e.key, e])), [events]);
  const shownIssues = useMemo(
    () =>
      hotelSite === 'all'
        ? state.deviations
        : state.deviations.filter((d) => !!d.eventKey && !!eventsByKey.get(d.eventKey)?.crossSites?.some((x) => x.site === hotelSite)),
    [state.deviations, hotelSite, eventsByKey],
  );

  const tickerItems = [
    `${liveCount} live events`,
    critical
      ? `${critical} critical issue${critical === 1 ? '' : 's'} 🔥`
      : state.deviations.length
        ? `${state.deviations.length} open issue${state.deviations.length === 1 ? '' : 's'}`
        : 'All good ✓',
    `${brokenLinks.length} broken link${brokenLinks.length === 1 ? '' : 's'}`,
    `Last audit ${latestRun ? fmtClock(latestRun.finishedAt) : '—'}`,
    state.schedule.enabled && state.schedule.nextRunAt ? `Next audit ${fmtClock(state.schedule.nextRunAt)} Dubai` : 'Schedule off',
  ];

  return (
    <>
      <header className="masthead">
        <div className="mast-inner">
          <div className="wordmark" aria-label="FIVE">
            FIVE
            <svg viewBox="0 0 10 12" aria-hidden>
              <path d="M0 0 10 6 0 12z" fill="currentColor" />
            </svg>
          </div>
          <MastNav active="monitor" />
          <button className="mast-cta" onClick={state.siteId === 'cross' ? () => setShowCompare(true) : runAudit} disabled={isAuditing}>
            {state.siteId === 'cross' && !isAuditing ? (
              <>
                Compare <Play />
              </>
            ) : isAuditing ? (
              <>
                Auditing{auditing ? ` ${Math.round(elapsed / 1000)}s` : '…'} <span className="spinner" aria-hidden />
              </>
            ) : (
              <>
                Run audit <Play />
              </>
            )}
          </button>
        </div>
      </header>

      <div className="ticker" role="status" aria-label={tickerItems.join(', ')}>
        <div className="ticker-track" aria-hidden suppressHydrationWarning>
          {[0, 1, 2, 3].map((k) => (
            <span key={k} className="ticker-group">
              {tickerItems.map((t, i) => (
                <span key={i} suppressHydrationWarning>
                  {t}
                  <span className="sep">|</span>
                </span>
              ))}
            </span>
          ))}
        </div>
      </div>

      <main className="wrap">
        <section className="hero">
          <nav className="site-groups" aria-label="Sites">
            {(
              [
                ['festive', ''],
                ['hotel', 'Hotels'],
                ['venue', 'Venues'],
                ['cross', ''],
              ] as const
            ).map(([group, label]) => (
              <div key={group} className="site-group">
                <span className="site-group-label">{label || '\u00a0'}</span>
                <div className="tabbar">
                  {state.sites
                    .filter((s) => s.group === group)
                    .map((s) => (
                      <a key={s.id} href={s.path} className={s.id === state.siteId ? 'active' : ''} aria-current={s.id === state.siteId ? 'page' : undefined}>
                        {s.tab}
                      </a>
                    ))}
                </div>
              </div>
            ))}
          </nav>
          <h1>
            {state.heading[0]}
            <br />
            {state.heading[1]}
          </h1>
          {state.siteId === 'cross' && (
            <div className="hotel-subtabs">
              <span className="muted">Shared with:</span>
              <div className="tabbar" role="tablist" aria-label="Hotel">
                {(
                  [
                    ['all', 'All sites'],
                    ['fivepalm', 'FIVE Palm'],
                    ['fiveluxe', 'FIVE LUXE'],
                    ['fivejvc', 'FIVE JVC'],
                  ] as const
                ).map(([k, v]) => (
                  <button key={k} role="tab" aria-selected={hotelSite === k} className={hotelSite === k ? 'active' : ''} onClick={() => setHotelSite(k)}>
                    {v}
                    {k !== 'all' && <span className="count-in"> {events.filter((e) => e.crossSites?.some((x) => x.site === k)).length}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="hero-actions">
            <button className="btn btn-dark btn-lg" onClick={state.siteId === 'cross' ? () => setShowCompare(true) : runAudit} disabled={isAuditing}>
              {state.siteId === 'cross' && !isAuditing ? (
                <>
                  Compare across sites <Play />
                </>
              ) : isAuditing ? (
                <>
                  <span className="spinner" aria-hidden /> Auditing{auditing ? `… ${Math.round(elapsed / 1000)}s` : '…'}
                </>
              ) : (
                <>
                  Run audit now <Play />
                </>
              )}
            </button>
            <button className="btn btn-outline btn-lg" onClick={() => setShowSchedule(true)}>
              Schedule audit <span className={`pill ${state.schedule.enabled ? 'pill-on' : ''}`}>{scheduleLabel}</span>
            </button>
          </div>
          <p className="meta">
            Last audit: <b suppressHydrationWarning>{latestRun ? ago(latestRun.finishedAt) : 'never'}</b>
            {latestRun && (
              <>
                {' '}
                ({fmtTime(latestRun.finishedAt)}, {latestRun.trigger}, {dur(latestRun.durationMs)})
              </>
            )}
            {latestRun && !latestRun.ok && <span className="error-inline"> · failed: {latestRun.error}</span>}
            <span className="dot-sep">·</span>
            Next:{' '}
            <b suppressHydrationWarning>
              {state.schedule.enabled && state.schedule.nextRunAt ? `${ago(state.schedule.nextRunAt)} (${fmtTime(state.schedule.nextRunAt)})` : 'not scheduled'}
            </b>
            <span className="dot-sep">·</span>
            Baseline: <b>{state.baseline ? fmtTime(state.baseline.takenAt) : 'not set'}</b>
            {state.site && <span className="dot-sep">·</span>}
            {state.site && (
              <a href={state.site} target="_blank" rel="noreferrer">
                {state.site.replace(/^https?:\/\//, '')} ↗
              </a>
            )}
          </p>
        </section>

        {state.storage === 'memory' && (
          <div className="banner banner-warn">
            No storage connected, so audit history and the baseline will be lost between runs. Connect Upstash Redis in Vercel → Storage and redeploy.
          </div>
        )}
        {!state.latest && (
          <div className="banner">
            <b>No audits yet.</b> Click <b>Run audit now</b>. The first audit saves the site as it is today as the ideal baseline.
          </div>
        )}

        <section className="kpis">
          <div className="kpi">
            <div className="kpi-label">{state.siteId === 'cross' ? 'Shared events' : 'Live events'}</div>
            <div className="kpi-value">{liveCount}</div>
            <div className="kpi-sub">
              {state.siteId === 'cross'
                ? `on two or more sites · ${events.filter((e) => !(e.problems ?? []).length).length} consistent`
                : isPenthouse
                ? `${events.filter((e) => e.onHomepage && e.checkout).length} with a verified checkout`
                : Object.entries(hotels)
                    .map(([h, n]) => `${hotelLabel(h).replace('FIVE ', '')} ${n}`)
                    .join(' · ') || '—'}
            </div>
          </div>
          <div className={`kpi ${critical ? 'kpi-bad' : state.deviations.length ? 'kpi-warn' : state.latest ? 'kpi-good' : ''}`}>
            <div className="kpi-label">Open issues</div>
            <div className="kpi-value">{state.latest ? state.deviations.length : '—'}</div>
            <div className="kpi-sub">
              {state.latest ? (critical ? `${critical} critical` : state.deviations.length ? 'Review below' : 'Matches the baseline') : 'Run an audit'}
            </div>
          </div>
          <div className={`kpi ${brokenLinks.length ? 'kpi-bad' : state.latest ? 'kpi-good' : ''}`}>
            <div className="kpi-label">Broken links</div>
            <div className="kpi-value">{state.latest ? brokenLinks.length : '—'}</div>
            <div className="kpi-sub">
              {state.siteId === 'cross'
                ? 'links are checked on each site’s own tab'
                : state.latest
                  ? `${Object.keys(links).length} links checked across ${events.length} events${blockedLinks.length ? ` · ${blockedLinks.length} unverified` : ''}${
                      knownBroken.length ? ` · ${knownBroken.length} more accepted (still broken)` : ''
                    }`
                  : '—'}
            </div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Last audit changes</div>
            <div className="kpi-value">{lastOk ? lastOk.changes.length : '—'}</div>
            <div className="kpi-sub">
              {state.runs.length} audit{state.runs.length === 1 ? '' : 's'} in history
            </div>
          </div>
        </section>

        <section className="grid">
          <div className="panel">
            <div className="panel-head">
              <div className="tabbar" role="tablist">
                <button role="tab" aria-selected={tab === 'issues'} className={tab === 'issues' ? 'active' : ''} onClick={() => setTab('issues')}>
                  Open issues ({shownIssues.length})
                </button>
                <button role="tab" aria-selected={tab === 'changes'} className={tab === 'changes' ? 'active' : ''} onClick={() => setTab('changes')}>
                  {selectedRunId ? `Audit ${fmtTime(selectedRun?.finishedAt)}` : 'Last audit changes'} ({selectedRun?.changes.length ?? 0})
                </button>
              </div>
              {tab === 'issues' && state.deviations.length > 0 && (
                <button className="btn btn-outline btn-sm" onClick={acceptBaseline} title="Treat the site as it is now as the ideal state">
                  Accept all
                </button>
              )}
            </div>
            {tab === 'issues' ? (
              <>
                <p className="panel-note">Everything that differs from the ideal baseline. Accept a change if it’s expected; events taken down after their date drop off automatically.</p>
                {knownBroken.length > 0 && (
                  <div className="known-broken">
                    <b>Accepted, but still broken ({knownBroken.length}):</b>
                    {knownBroken.map((l) => (
                      <div key={l.url}>
                        <a href={l.url} target="_blank" rel="noreferrer">
                          {l.url.replace(/^https?:\/\//, '')}
                        </a>{' '}
                        <span className="muted">returns {l.code || 'no response'}</span>
                      </div>
                    ))}
                  </div>
                )}
                <ChangeList changes={shownIssues} onAccept={acceptOne} accepting={accepting} empty={state.latest ? '✓ The site matches the baseline. Nothing to fix.' : 'Run the first audit to set the baseline.'} />
              </>
            ) : (
              <>
                <p className="panel-note">What changed since the audit before it. These are the alerts that were sent.</p>
                <ChangeList changes={selectedRun?.changes ?? []} empty={selectedRun?.baseline ? 'This audit set the baseline.' : 'No changes in this audit.'} />
              </>
            )}
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Audit history</h3>
            </div>
            {state.runs.length === 0 ? (
              <p className="empty">No audits yet.</p>
            ) : (
              <ul className="runs">
                {state.runs.map((r) => (
                  <li key={r.id}>
                    <button
                      className={`run ${selectedRunId === r.id ? 'run-active' : ''}`}
                      onClick={() => {
                        setSelectedRunId(r.id);
                        setTab('changes');
                      }}
                    >
                      <span className={`run-status ${!r.ok ? 'run-fail' : r.changes.some((c) => c.severity === 'critical') ? 'run-crit' : r.changes.length ? 'run-change' : 'run-ok'}`} />
                      <span className="run-main">
                        <span className="run-time">{fmtTime(r.finishedAt)}</span>
                        <span className="run-meta">
                          {r.trigger === 'manual' ? 'Manual' : 'Scheduled'} · {dur(r.durationMs)}
                          {r.notified.length ? ` · sent to ${r.notified.join(', ')}` : ''}
                        </span>
                      </span>
                      <span className="run-result">
                        {!r.ok ? 'Failed' : r.baseline ? 'Baseline' : r.changes.length ? `${r.changes.length} change${r.changes.length === 1 ? '' : 's'}` : 'No changes'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section className="panel events">
          <div className="panel-head">
            <h3>Events ({rows.length})</h3>
            <div className="picker-tools">
              <label className="check">
                <input type="checkbox" checked={issuesOnly} onChange={(e) => setIssuesOnly(e.target.checked)} /> Issues only
              </label>
              <input className="search" type="search" placeholder="Search events…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search events" />
            </div>
          </div>
          {!isPenthouse && (
          <div className="filter-row">
            <div className="tabbar" role="tablist" aria-label="Hotel">
              {[['all', 'All hotels'], ...Object.entries(HOTEL_LABELS)].map(([k, v]) => (
                <button key={k} role="tab" aria-selected={hotel === k} className={hotel === k ? 'active' : ''} onClick={() => setHotel(k)}>
                  {v}
                </button>
              ))}
            </div>
            <div className="tabbar" role="tablist" aria-label="Category">
              {[['all', 'All'], ...Object.entries(CATEGORY_LABELS)].map(([k, v]) => (
                <button key={k} role="tab" aria-selected={cat === k} className={cat === k ? 'active' : ''} onClick={() => setCat(k)}>
                  {v}
                </button>
              ))}
            </div>
          </div>
          )}

          {events.length === 0 ? (
            <p className="empty">No data yet. Run an audit.</p>
          ) : rows.length === 0 ? (
            <div className="empty">
              No events match these filters.{' '}
              <button
                className="link-btn"
                onClick={() => {
                  setCat('all');
                  setHotel('all');
                  setQuery('');
                  setIssuesOnly(false);
                }}
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="ev-table">
                <thead>
                  {state.siteId === 'cross' ? (
                    <tr>
                      <th />
                      <th>Event</th>
                      <th>Date</th>
                      <th>On</th>
                    </tr>
                  ) : isPenthouse ? (
                    <tr>
                      <th>Page</th>
                      <th>{state.siteId.startsWith('five') ? 'Event card' : 'Event page'}</th>
                      <th>Date</th>
                      <th>{state.siteId.startsWith('five') ? 'BOOK NOW opens' : 'Checkout opens (BUY NOW)'}</th>
                      <th>Booking buttons checked</th>
                    </tr>
                  ) : (
                    <tr>
                      <th>Status</th>
                      <th>Event</th>
                      <th>Category</th>
                      <th>Hotel</th>
                      <th>Date</th>
                      <th className="num">Price (AED)</th>
                    </tr>
                  )}
                </thead>
                <tbody>
                  {rows.map((e) =>
                    state.siteId === 'cross' ? (
                      <CrossRow key={e.key} e={e} issue={issueKeys.has(e.key)} r={rowIssues.get(e.key)} />
                    ) : isPenthouse ? (
                      <PenthouseRow key={e.key} e={e} link={links[e.url]} issue={issueKeys.has(e.key)} r={rowIssues.get(e.key)} />
                    ) : (
                      <EventRow key={e.key} e={e} link={links[e.url]} issue={issueKeys.has(e.key)} r={rowIssues.get(e.key)} />
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      <footer className="foot">
        <div className="wordmark wordmark-sm" aria-hidden>
          FIVE
          <svg viewBox="0 0 10 12">
            <path d="M0 0 10 6 0 12z" fill="currentColor" />
          </svg>
        </div>
        <span>Events monitor · internal tool</span>
      </footer>

      {showCompare && <CompareDialog state={state} onClose={() => setShowCompare(false)} onDone={refresh} />}

      {showSchedule && (
        <ScheduleDialog
          state={state}
          onClose={() => setShowSchedule(false)}
          onSaved={(msg) => {
            setShowSchedule(false);
            setToast({ kind: 'ok', text: msg });
            refresh();
          }}
        />
      )}

      {toast && (
        <div className={`toast toast-${toast.kind}`} role="status">
          {toast.text}
        </div>
      )}
    </>
  );
}
