'use client';

import { useEffect, useMemo, useState } from 'react';
import type { VenueChecklist } from '@/lib/checklist';
import MastNav from './MastNav';

const STORE = 'events-checklist:v1';
type Ticks = Record<string, Record<string, boolean>>; // venue id → item key → ticked

export default function Checklist({ lists }: { lists: VenueChecklist[] }) {
  const [venue, setVenue] = useState(lists[0]?.id ?? '');
  const [ticks, setTicks] = useState<Ticks>({});

  // Ticks are kept in this browser, so a half-done checklist survives a refresh.
  useEffect(() => {
    try {
      setTicks(JSON.parse(localStorage.getItem(STORE) ?? '{}'));
    } catch {
      /* ignore */
    }
    const fromHash = decodeURIComponent(location.hash.slice(1));
    if (lists.some((l) => l.id === fromHash)) setVenue(fromHash);
  }, [lists]);
  const save = (next: Ticks) => {
    setTicks(next);
    localStorage.setItem(STORE, JSON.stringify(next));
  };

  const list = lists.find((l) => l.id === venue);
  const keys = useMemo(() => (list ? list.sections.flatMap((s, si) => s.items.map((_, ii) => `${si}.${ii}`)) : []), [list]);
  const done = list ? keys.filter((k) => ticks[list.id]?.[k]).length : 0;

  const toggle = (k: string) => list && save({ ...ticks, [list.id]: { ...ticks[list.id], [k]: !ticks[list.id]?.[k] } });
  const reset = () => list && save({ ...ticks, [list.id]: {} });
  const pick = (id: string) => {
    setVenue(id);
    history.replaceState(null, '', `#${id}`);
  };

  return (
    <>
      <header className="masthead">
        <div className="mast-inner">
          <a href="/" className="wordmark" aria-label="FIVE">
            FIVE
            <svg viewBox="0 0 10 12" aria-hidden>
              <path d="M0 0 10 6 0 12z" fill="currentColor" />
            </svg>
          </a>
          <MastNav active="checklist" />
          <span />
        </div>
      </header>

      <main className="wrap">
        <section className="hero">
          <h1>
            Events checklist
            <br />
            before an event goes live
          </h1>
          {!lists.length ? (
            <p className="muted cl-empty">No checklists yet — venues and their lists will appear here.</p>
          ) : (
            <>
              <div className="cl-cards" role="tablist" aria-label="Venue">
                {lists.map((l) => {
                  const total = l.sections.reduce((n, s) => n + s.items.length, 0);
                  const ticked = Object.values(ticks[l.id] ?? {}).filter(Boolean).length;
                  return (
                    <button
                      key={l.id}
                      role="tab"
                      aria-selected={l.id === venue}
                      className={`cl-card${l.id === venue ? ' active' : ''}`}
                      onClick={() => pick(l.id)}
                    >
                      <span className="cl-card-name">{l.venue}</span>
                      <span className="cl-card-meta">
                        {total ? `${Math.min(ticked, total)} / ${total} checked` : 'No items yet'}
                        {l.cms ? ` · ${l.cms}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {list && (
          <section className="panel cl-panel">
            <div className="cl-head">
              <div>
                <h2>{list.venue}</h2>
                {list.cms && <p className="muted">Added in {list.cms}</p>}
              </div>
              <div className="cl-progress">
                {keys.length > 0 && (
                  <span className={done === keys.length ? 'cl-count cl-all' : 'cl-count'}>
                    {done} / {keys.length}
                  </span>
                )}
                {keys.length > 0 && (
                  <button className="btn btn-outline" onClick={reset} disabled={!done}>
                    Reset
                  </button>
                )}
              </div>
            </div>
            <div className="cl-bar" aria-hidden>
              <span style={{ width: `${keys.length ? (done / keys.length) * 100 : 0}%` }} />
            </div>
            {list.sections.map((s, si) => (
              <div key={si} className="cl-section">
                {s.tab && s.tab !== list.sections[si - 1]?.tab && <h2 className="cl-tab">{s.tab} tab</h2>}
                {s.title && <h3>{s.title}</h3>}
                <ul className="cl-items">
                  {s.items.map((it, ii) => {
                    const k = `${si}.${ii}`;
                    const on = !!ticks[list.id]?.[k];
                    return (
                      <li key={k} className={on ? 'cl-done' : ''}>
                        <label>
                          <input type="checkbox" checked={on} onChange={() => toggle(k)} />
                          <span>
                            <span className="cl-text">{it.text}</span>
                            {it.note && (
                              <span className="cl-note">
                                {it.note.split(/\*\*(.+?)\*\*/).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}
                              </span>
                            )}
                          </span>
                        </label>
                        {it.copy && <CopyBlock html={it.copy.html} text={it.copy.text} />}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {!keys.length && <p className="muted cl-empty">No items yet for {list.venue}.</p>}
            {done === keys.length && keys.length > 0 && <p className="cl-finished">✓ All checked — ready to publish.</p>}
          </section>
        )}
      </main>
    </>
  );
}

/** Paste-ready text with a Copy button: copies formatted (bold, line breaks) for the CMS editor, plain text elsewhere. */
function CopyBlock({ html, text }: { html: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) }),
      ]);
    } catch {
      await navigator.clipboard.writeText(text);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="cl-copy">
      <div className="cl-copy-text" dangerouslySetInnerHTML={{ __html: html }} />
      <button className="btn btn-outline cl-copy-btn" onClick={copy}>
        {copied ? '✓ Copied' : 'Copy'}
      </button>
    </div>
  );
}
