import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CaretDown, CaretLeft, CaretRight, Lock, PencilSimpleLine, Plus, Quotes, X } from '@da-editor/kit/icons';
import type { Diagnostic } from '@da-editor/contract';
import { inText, newReferenceId, parseAuthors, parseDoi, referenceTypes, type CiteStyle, type Reference } from '@da-editor/citations';
import { FellowGlyph, useDismiss } from '@da-editor/kit';
import { BASE_CSS, themeCss, type CitationIssue, type PageDoc, type PageNode, type ReviewComment } from '@da-editor/page-engine';
import { plainText } from '@da-editor/rich-text';
import { StaticPage } from './canvas';
import type { ViewStore } from './view-store';

/* ---------------------------------------------------------------- review */

export type Suggestion = { id: string; title: string; detail?: string | undefined };

/** A change previewed on the page, decided here beside it (never in a bar over the page). */
export type Deciding = { title: string; detail?: string | undefined; hostId?: string | undefined; onAccept: () => void; onReject: () => void; onRetry?: (() => void) | undefined };

function DecideActions({ d }: { d: Deciding }) {
  return (
    <div className="ps-decide" role="group" aria-label="Suggested change">
      {d.onRetry && <button type="button" className="ek-pill is-tonal is-small" onClick={d.onRetry}>Try again</button>}
      <button type="button" className="ek-pill is-tonal is-small" onClick={d.onReject}>Reject</button>
      <button type="button" className="ek-pill is-primary is-small" onClick={d.onAccept}>Accept</button>
    </div>
  );
}

export function ReviewPanel({ suggestions, onReview, deciding, reviewer, comments, activeComment, onComment, checks, citationIssues, onPick, onFix, nodeName }: {
  suggestions: Suggestion[];
  onReview: (id: string) => void;
  deciding?: Deciding | undefined;
  reviewer: { running: boolean; message: string | null; on: boolean; run: (() => void) | null; linked: boolean };
  comments: ReviewComment[];
  activeComment: number | null;
  onComment: (c: ReviewComment) => void;
  checks: Diagnostic[];
  citationIssues: CitationIssue[];
  onPick: (nodeId: string) => void;
  onFix: (d: Diagnostic) => void;
  nodeName: (nodeId: string) => string;
}) {
  const order = { error: 0, warning: 1, info: 2 } as const;
  const sorted = [...checks].sort((a, b) => order[a.severity] - order[b.severity]);
  const tag = (c: ReviewComment) => (c.kind === 'model' ? 'DaFellow' : c.kind === 'citations' ? 'Citations' : `Brief point ${c.requirement}`);
  return (
    <div className="ps-review">
      {deciding && !deciding.hostId && (
        <div className="ek-card-box ps-suggestion is-open">
          <div className="ps-row"><FellowGlyph size={15} /><strong>{deciding.title}</strong></div>
          {deciding.detail && <p className="ek-muted">{deciding.detail}</p>}
          <DecideActions d={deciding} />
        </div>
      )}
      {suggestions.length > 0 && (
        <>
          <p className="ek-section-title">From DaFellow</p>
          {suggestions.map((s) => {
            const open = deciding?.hostId === s.id;
            return (
              <div key={s.id} className={`ek-card-box ps-suggestion${open ? ' is-open' : ''}`}>
                <div className="ps-row"><FellowGlyph size={15} /><strong>{s.title}</strong></div>
                {s.detail && <p className="ek-muted">{s.detail}</p>}
                {open ? <DecideActions d={deciding!} /> : <button type="button" className="ek-pill is-tonal is-small ps-review-btn" onClick={() => onReview(s.id)}>Show on the page</button>}
              </div>
            );
          })}
        </>
      )}
      <div className="ek-card-box">
        <div className="ps-row">
          <FellowGlyph size={15} /><strong>Read it like a marker</strong>
          {reviewer.on && <span className="ek-muted-sm">· {comments.length ? `${comments.length} comment${comments.length === 1 ? '' : 's'}` : 'all clear'}</span>}
        </div>
        {!reviewer.on && <p className="ek-muted">Reads your document against the brief and leaves numbered comments in the margin where something is missing. It never types into your work.</p>}
        {reviewer.on && !comments.length && <p className="ek-muted">Nothing in the brief is missing and every citation is linked. DaFellow’s model can still comment on argument and clarity.</p>}
        {comments.length > 0 && (
          <div className="ps-comments">
            {comments.map((c) => (
              <button key={c.n} type="button" className={`ps-comment${activeComment === c.n ? ' is-active' : ''}`} onClick={() => onComment(c)}>
                <span className={`ps-comment-n${c.kind === 'model' ? ' is-model' : ''}`}>{c.n}</span>
                <span className="ps-comment-body">
                  <small>{tag(c)}{c.nodeId ? '' : ' · whole document'}</small>
                  {c.text}
                </span>
              </button>
            ))}
            <p className="ek-muted-sm" style={{ margin: '4px 2px 0' }}>Rule comments update as you write: fix the gap and its number goes away.</p>
          </div>
        )}
        {reviewer.message && <p className="ps-note">{reviewer.message}</p>}
        <button type="button" className="ek-pill is-tonal is-small" style={{ marginTop: 10 }} disabled={!reviewer.run || reviewer.running} onClick={() => reviewer.run?.()}>
          {reviewer.running ? 'Reading…' : !reviewer.linked ? 'Link an assessment first' : reviewer.on ? 'Read again' : 'Run the reviewer'}
        </button>
      </div>
      {!reviewer.on && (
        <>
          <p className="ek-section-title">Citations</p>
          {citationIssues.length === 0 ? <p className="ek-muted">Every citation points to a saved source.</p> : citationIssues.map((c, i) => (
            <button key={i} type="button" className="ps-check" onClick={() => c.nodeId && onPick(c.nodeId)}>
              <span className="ps-dot is-warning" />
              <span>{c.message}</span>
            </button>
          ))}
        </>
      )}
      <p className="ek-section-title">Design check</p>
      {!sorted.length && <p className="ek-muted">Nothing to fix. Pages read well and fit.</p>}
      {sorted.map((d, i) => (
        <div key={i} className="ps-check" role="button" tabIndex={0} onClick={() => d.nodeId && onPick(d.nodeId)} onKeyDown={(e) => e.key === 'Enter' && d.nodeId && onPick(d.nodeId)}>
          <span className={`ps-dot is-${d.severity}`} />
          <span style={{ flex: 1 }}>
            {d.nodeId && <small className="ps-check-where">{nodeName(d.nodeId)}</small>}
            {d.message}
            {d.code === 'page-overflow' && (
              <button type="button" className="ek-pill is-tonal is-small" style={{ marginTop: 8 }} onClick={(e) => { e.stopPropagation(); onFix(d); }}>Continue on next page</button>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}

/* --------------------------------------------------------------- outline */

export function OutlinePanel({ doc, selectedId, onSelect, label }: { doc: PageDoc; selectedId: string | null; onSelect: (id: string) => void; label: (n: PageNode | undefined) => string }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const summary = useMemo(() => {
    const out = new Map<string, string>();
    for (const n of Object.values(doc.nodes)) if (n.type === 'text') out.set(n.id, plainText(n.content).replace(/\s+/g, ' ').trim().slice(0, 48));
    return out;
  }, [doc.nodes]);
  const row = (id: string, depth: number, pageNo?: number): ReactNode => {
    const node = doc.nodes[id];
    if (!node) return null;
    const kids = node.type === 'frame' ? node.children : [];
    const open = !collapsed.has(id) && depth < 6;
    const text = summary.get(id);
    return (
      <li key={id}>
        <div className={`ps-ol-row${selectedId === id ? ' is-selected' : ''}`} style={{ paddingLeft: 4 + depth * 14 }}>
          {kids.length ? (
            <button type="button" className="ps-ol-caret" aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(id)) n.delete(id); else n.add(id); return n; })}>
              {open ? <CaretDown size={11} /> : <CaretRight size={11} />}
            </button>
          ) : <span className="ps-ol-caret" />}
          <button type="button" className="ps-ol-label" onClick={() => onSelect(id)}>
            <span className="ps-ol-kind">{pageNo ? `${doc.mode === 'slides' ? 'Slide' : 'Page'} ${pageNo}` : label(node)}</span>
            {text && <span className="ps-ol-text">{text}</span>}
            {node.locked && <Lock size={11} />}
          </button>
        </div>
        {kids.length > 0 && open && <ul>{kids.map((k) => row(k, depth + 1))}</ul>}
      </li>
    );
  };
  return <ul className="ps-ol">{doc.pages.map((p, i) => row(p, 0, i + 1))}</ul>;
}

/* ---------------------------------------------------------- slide strip */

/** Slide thumbnail: the editor's renderer, scaled, with no editors mounted. Unchanged slides do not re-render. */
export function SlideThumb({ store, doc, pageId, width }: { store: ViewStore; doc: PageDoc; pageId: string; width: number }) {
  const scale = width / doc.size.width;
  return (
    <div className="ps-thumb dfp-doc" style={{ width, height: doc.size.height * scale }} aria-hidden="true">
      <div style={{ width: doc.size.width, height: doc.size.height, transform: `scale(${scale})`, transformOrigin: '0 0', pointerEvents: 'none' }}>
        <StaticPage store={store} id={pageId} pageNo={doc.pages.indexOf(pageId) + 1} />
      </div>
    </div>
  );
}

export function SlideStrip({ store, doc, active, onPick, onAdd, onMove, changed }: { store: ViewStore; doc: PageDoc; active: number; onPick: (i: number) => void; onAdd: () => void; onMove: (from: number, to: number) => void; /** Board 28 G6 · slides DaFellow changed carry a pencil until you decide. */ changed?: ReadonlySet<string> }) {
  const themeStyle = useMemo(() => `${BASE_CSS}\n${themeCss(doc.theme, '.ps-strip .dfp-doc')}`, [doc.theme]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>(`[data-slide="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);
  return (
    <nav className="ps-strip" ref={ref} aria-label="Slides" onKeyDown={(e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const to = Math.max(0, Math.min(doc.pages.length - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
        if (e.altKey) onMove(active, to);
        onPick(to);
      }
    }}>
      <style>{themeStyle}</style>
      {doc.pages.map((p, i) => (
        <button key={p} type="button" data-slide={i} className={`ps-strip-item${i === active ? ' is-active' : ''}`} onClick={() => onPick(i)} aria-label={`Slide ${i + 1}`} aria-current={i === active}>
          <span className="ps-strip-no">{i + 1}</span>
          <SlideThumb store={store} doc={doc} pageId={p} width={150} />
          {doc.notes?.[p] && <span className="ps-strip-notes" title="Has speaker notes" />}
          {changed?.has(p) && <span className="ps-strip-changed" title="DaFellow changed this slide"><PencilSimpleLine size={13} /></span>}
        </button>
      ))}
      <button type="button" className="ps-strip-add" onClick={onAdd} aria-label="New slide"><Plus size={16} /></button>
    </nav>
  );
}

/* -------------------------------------------------------------- presenter */

export function Presenter({ store, doc, start, rehearse, onClose }: { store: ViewStore;  doc: PageDoc; start: number; rehearse: boolean; onClose: (timings?: number[]) => void }) {
  const [i, setI] = useState(start);
  const [now, setNow] = useState(() => Date.now());
  const began = useRef(Date.now());
  const slideStart = useRef(Date.now());
  const timings = useRef<number[]>(doc.pages.map(() => 0));
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const themeStyle = useMemo(() => `${BASE_CSS}\n${themeCss(doc.theme, '.ps-present .dfp-doc')}`, [doc.theme]);
  useEffect(() => {
    const go = (to: number) => {
      timings.current[i] = (timings.current[i] ?? 0) + (Date.now() - slideStart.current);
      slideStart.current = Date.now();
      if (to >= doc.pages.length) return onClose(rehearse ? timings.current : undefined);
      setI(Math.max(0, to));
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); timings.current[i] = (timings.current[i] ?? 0) + (Date.now() - slideStart.current); onClose(rehearse ? timings.current : undefined); }
      else if (['ArrowRight', 'ArrowDown', ' ', 'PageDown', 'Enter'].includes(e.key)) { e.preventDefault(); go(i + 1); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); go(i - 1); }
    };
    const resize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('keydown', key);
    window.addEventListener('resize', resize);
    const tick = rehearse ? window.setInterval(() => setNow(Date.now()), 500) : 0;
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', resize);
      window.clearInterval(tick);
    };
  }, [doc.pages.length, i, onClose, rehearse]);
  const width = Math.min(size.w, (size.h - (rehearse ? 120 : 0)) * (doc.size.width / doc.size.height));
  const page = doc.pages[i]!;
  const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}`;
  return (
    <div className="ps-present" role="dialog" aria-label="Presenting" onClick={() => {
      timings.current[i] = (timings.current[i] ?? 0) + (Date.now() - slideStart.current);
      slideStart.current = Date.now();
      if (i + 1 >= doc.pages.length) onClose(rehearse ? timings.current : undefined);
      else setI(i + 1);
    }}>
      <style>{themeStyle}</style>
      <SlideThumb store={store} doc={doc} pageId={page} width={width} />
      {rehearse && (
        <div className="ps-rehearse" onClick={(e) => e.stopPropagation()}>
          <span>Slide {i + 1} of {doc.pages.length}</span>
          <strong>{mmss(now - slideStart.current)}</strong>
          <span>Total {mmss(now - began.current)}</span>
          {doc.notes?.[page] && <p>{doc.notes[page]}</p>}
          <button type="button" className="ek-pill is-tonal is-small" onClick={() => { timings.current[i] = (timings.current[i] ?? 0) + (Date.now() - slideStart.current); onClose(timings.current); }}>Finish</button>
        </div>
      )}
      <button type="button" className="ps-present-close" aria-label="Stop presenting" onClick={(e) => { e.stopPropagation(); onClose(rehearse ? timings.current : undefined); }}><X size={16} /></button>
    </div>
  );
}

/* ----------------------------------------------------------- cite picker */

export type CiteSource = { id: string; title: string; kind: string; reference?: Reference | undefined };

const typeLabels: Record<(typeof referenceTypes)[number], string> = {
  'article-journal': 'Journal article', book: 'Book', chapter: 'Book chapter', webpage: 'Web page', report: 'Report', lecture: 'Lecture or slides', document: 'Document',
};

/** Pick a saved reference or a course source, or add one by hand; then insert at the cursor. */
export function CitePicker({ at, style, refs, sources, onInsert, onClose }: {
  at: { left: number; top: number };
  style: CiteStyle;
  refs: Reference[];
  sources: CiteSource[];
  onInsert: (ref: Reference, locator: string) => void;
  onClose: () => void;
}) {
  const ref = useDismiss(true, onClose);
  const [mode, setMode] = useState<'pick' | 'add'>('pick');
  const [q, setQ] = useState('');
  const [locator, setLocator] = useState('');
  const [form, setForm] = useState({ type: 'webpage' as Reference['type'], authors: '', year: '', title: '', container: '', link: '' });
  const library = useMemo(() => {
    const fromSources = sources.filter((s) => s.reference && !refs.some((r) => r.id === s.reference!.id)).map((s) => ({ ...s.reference!, courseSource: s.reference!.courseSource ?? { id: s.id, version: '' } }));
    const all = [...refs, ...fromSources];
    const needle = q.toLowerCase();
    return needle ? all.filter((r) => `${r.title} ${(r.author ?? []).map((a) => ('literal' in a ? a.literal : a.family)).join(' ')}`.toLowerCase().includes(needle)) : all;
  }, [refs, sources, q]);
  const add = () => {
    const doi = parseDoi(form.link);
    const reference: Reference = {
      id: newReferenceId(), type: form.type, title: form.title.trim() || 'Untitled source',
      ...(form.authors.trim() ? { author: parseAuthors(form.authors) } : {}),
      ...(Number(form.year) ? { issued: { year: Number(form.year) } } : {}),
      ...(form.container.trim() ? { containerTitle: form.container.trim() } : {}),
      ...(doi ? { doi } : /^https?:\/\//.test(form.link.trim()) ? { url: form.link.trim() } : {}),
    };
    onInsert(reference, locator.trim());
  };
  return (
    <div ref={ref} className="ps-cite" style={{ left: at.left, top: at.top }} data-keep-editing role="dialog" aria-label="Cite a source">
      <div className="ps-cite-head">
        <Quotes size={16} />
        <strong>{mode === 'pick' ? 'Cite a source' : 'Add a source'}</strong>
        <span className="ek-muted-sm" style={{ marginLeft: 'auto' }}>{style.toUpperCase()}</span>
      </div>
      {mode === 'pick' ? (
        <>
          <input className="ps-input" autoFocus placeholder="Search your sources…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="ps-cite-list">
            {library.length === 0 && <p className="ek-muted" style={{ padding: '8px 4px' }}>No saved sources yet. Add one, or cite from “From the brief”.</p>}
            {library.map((r) => (
              <button key={r.id} type="button" className="ps-cite-item" onClick={() => onInsert(r, locator.trim())}>
                <span className="ps-cite-title">{r.title}</span>
                <span className="ps-cite-meta">{inText(r, style, locator.trim())}{r.courseSource ? ' · course source' : ''}</span>
              </button>
            ))}
          </div>
          <div className="ps-cite-foot">
            <input className="ps-input is-small" placeholder="Page or slide (optional)" value={locator} onChange={(e) => setLocator(e.target.value)} />
            <button type="button" className="ek-pill is-tonal is-small" onClick={() => setMode('add')}><Plus size={13} /> New source</button>
          </div>
        </>
      ) : (
        <div className="ps-cite-form">
          <select className="ps-input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as Reference['type'] })}>
            {referenceTypes.map((t) => <option key={t} value={t}>{typeLabels[t]}</option>)}
          </select>
          <input className="ps-input" autoFocus placeholder="Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <input className="ps-input" placeholder="Authors (Last, First; Last, First) or organisation" value={form.authors} onChange={(e) => setForm({ ...form, authors: e.target.value })} />
          <div className="ps-row">
            <input className="ps-input" placeholder="Year" value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value.replace(/\D/g, '').slice(0, 4) })} style={{ width: 80 }} />
            <input className="ps-input" placeholder={form.type === 'article-journal' ? 'Journal' : 'Website or publisher'} value={form.container} onChange={(e) => setForm({ ...form, container: e.target.value })} />
          </div>
          <input className="ps-input" placeholder="DOI or URL" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} />
          <div className="ps-cite-foot">
            <button type="button" className="ek-pill is-tonal is-small" onClick={() => setMode('pick')}><CaretLeft size={13} /> Back</button>
            <button type="button" className="ek-pill is-primary is-small" disabled={!form.title.trim()} onClick={add}>Add and cite</button>
          </div>
        </div>
      )}
    </div>
  );
}
