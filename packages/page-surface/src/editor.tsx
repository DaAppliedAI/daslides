import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Editor } from '@tiptap/react';
import { DotsSixVertical, FileDoc, FileHtml, FilePdf, Link, ListChecks, Play, Rows, ShieldCheck, UserPlus, X } from '@da-editor/kit/icons';
import type { Anchor, Diagnostic, Proposal as HostProposal } from '@da-editor/contract';
import { inText, type CiteStyle, type Reference } from '@da-editor/citations';
import { BriefPanel, EditorShell, FellowGlyph, type AskOutcome, type SaveSnapshot, type ShellNotice, Menu, StatusPill, Swatches as SwatchGrid, ZoomPill, type ShareItem, ReviewBar, ReviewPill, hostReview, reviewCounts, reviewOutcome, reviewReduce, startReview, useReviewKeys, type ReviewAction, type ReviewState } from '@da-editor/kit';
import { flatten, insertInline, parseRichText, plainText, toOffset, wordCount, type RichNode, type RichText } from '@da-editor/rich-text';
import {
  BASE_CSS, PAGES, PAGE_SIZES, ancestors, applyTransaction, briefCoverage, checkCitations, reviewComments, childrenOf, citeStyleOps, cloneSubtree, contextPacket, designChecks, duplicateOps,
  insertPageOps, layoutChecks, newNodeId, nudgeOps, paginateOps, parentOf, referenceListNode, referenceListOps, isDescendant, resolveTextStyle, swapTheme, themeCss, transaction,
  type FrameNode, type PageDoc, type PageNode, type PageOp, type PageTransaction, type ReviewComment, type TextRole,
} from '@da-editor/page-engine';
import { CompactBar, commandsFor, ribbonFor, tabsFor, type MarkName, type PanelId, type RibbonApi } from './ribbons';
import { CitePicker, OutlinePanel, Presenter, ReviewPanel, SlideStrip } from './panels';
import { PageSlot } from './canvas';
import type { Brief, Evidence, QuickCommand, SurfaceHost } from './host';
import { buildInsert, type InsertKind } from './inserts';
import { captureRects, measurePage, playFlip } from './measure';
import { useDocument } from './state';
import { pinnedKey, TextEditor, type TextSelectionInfo } from './text-editor';
import { AssistBox, TextPill, type AssistChoice, type PillCommand } from './ui';
import { createViewStore } from './view-store';
import { REVIEW_WASH_FOCUS, pageReview, reviewTitle, reviewView, revertOps, undoTransaction, type PageReview } from './review';

type Caret = { x: number; y: number } | 'end' | 'all';
type Sel = { kind: 'none' } | { kind: 'node'; id: string } | { kind: 'text'; id: string; caret?: Caret };
type Proposal = { tx: PageTransaction; preview: PageDoc; changed: string[]; title: string; explanation?: string; before?: string; after?: string; focus: string; retry?: () => void; hostId?: string; review: PageReview };
type Opening = Omit<Proposal, 'review'>;
/** G5 · what was decided, said once; Undo puts the whole review back while nothing else has changed. */
type Decided = { title: string; state: ReviewState; revision: number; revert: PageOp[] | null };
/** Floating AI UI is anchored in canvas coordinates (and to the live editor range), so it scrolls with the text. */
type Assist = { anchor: Anchor; quote: string; box: Box; range: { from: number; to: number } | null; note: string | null; working: boolean; evidence?: Evidence[] | undefined };
type Box = { left: number; top: number; width: number; height: number };
type DropHint = { container: Box; line: Box; horizontal: boolean } | null;
type Guide = { left: number; top: number; width: number; height: number };

const roleLabels: Array<[TextRole, string]> = [['display', 'Display'], ['title', 'Title'], ['heading', 'Heading'], ['subheading', 'Subheading'], ['lead', 'Lead'], ['body', 'Body'], ['label', 'Label'], ['stat', 'Big number'], ['quote', 'Quote'], ['caption', 'Caption'], ['small', 'Small print']];
/** Every text run carries the mark (used to toggle formatting on a whole selected box). */
function allHave(node: RichNode, mark: string): boolean {
  if (node.type === 'text') return !!node.marks?.some((m) => m.type === mark);
  const kids = node.content ?? [];
  const texts = kids.filter((k) => k.type !== 'hardBreak');
  return texts.length > 0 && texts.every((k) => allHave(k, mark));
}

const quickTitles: Record<QuickCommand, string> = { improve: 'Improved writing', grammar: 'Fixed spelling & grammar', shorten: 'Shorter version', longer: 'Longer version', simplify: 'Simpler language', rewrite: 'Rewrite', tone: 'New tone' };

function nodeLabel(node: PageNode | undefined) {
  if (!node) return '';
  if (node.name) return node.name;
  if (node.type === 'text') return roleLabels.find(([r]) => r === node.role)?.[1] ?? 'Text';
  if (node.type === 'frame') return node.role === 'page' ? 'Page' : node.role ? node.role[0]!.toUpperCase() + node.role.slice(1) : node.layout.type === 'grid' ? 'Grid' : 'Group';
  return node.type === 'graphic' ? 'Artwork' : node.type[0]!.toUpperCase() + node.type.slice(1);
}

const askWords: Record<Exclude<PillCommand, 'chat'>, string | undefined> = {
  edit: undefined,
  rewrite: 'Rewrite this selection.',
  shorten: 'Make this selection shorter.',
  evidence: 'Find evidence for this selection in my selected course sources. Say which parts have none.',
  explain: 'Explain this selection using the available context.',
};
const askOptions = [
  { id: 'rewrite', group: 'Edit the words', label: 'Rewrite', icon: 'pencil' as const, text: askWords.rewrite! },
  { id: 'shorten', group: 'Edit the words', label: 'Shorten', icon: 'shorten' as const, text: askWords.shorten! },
  { id: 'evidence', group: 'Edit the words', label: 'Find evidence in course sources', icon: 'search' as const, text: askWords.evidence! },
  { id: 'explain', group: 'Edit the words', label: 'Explain', icon: 'question' as const, text: askWords.explain! },
];

export function PageEditor({ doc: initial, host, kindLabel, agent, onSaveState, onHome }: {
  doc: PageDoc;
  host: SurfaceHost;
  kindLabel?: string;
  agent?: { node: React.ReactNode; docked: boolean } | undefined;
  /** Lets the app guard navigation: unsaved or paused work must not be dropped silently. */
  onHome?: (() => void) | undefined;
  onSaveState?: ((snapshot: SaveSnapshot) => void) | undefined;
}) {
  const slides = initial.mode === 'slides';
  const state = useDocument(initial, host);
  useEffect(() => {
    onSaveState?.(state.save);
  }, [state.save, onSaveState]);
  const { doc, commit } = state;
  const docRef = state.ref;
  const [sel, setSel] = useState<Sel>({ kind: 'none' });
  const selRef = useRef(sel);
  selRef.current = sel;
  const [hover, setHover] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  // Board 28 G1–G9 · the proposal, change by change: what's kept, what's put back, which one is in focus.
  const [review, setReview] = useState<ReviewState | null>(null);
  const [decided, setDecided] = useState<Decided | null>(null);
  const [assist, setAssist] = useState<Assist | null>(null);
  const [textSel, setTextSel] = useState<TextSelectionInfo | null>(null);
  const [marks, setMarks] = useState<Record<MarkName, boolean>>({ bold: false, italic: false, underline: false, strike: false, subscript: false, superscript: false });
  const [textAttrs, setTextAttrs] = useState<{ font: string | null; size: number | null }>({ font: null, size: null });
  const [panelTab, setPanelTab] = useState<PanelId>('brief');
  const [panelOpen, setPanelOpen] = useState(() => !slides && !!host.brief);
  const [ribbonTab, setRibbonTab] = useState('home');
  const [slideIndex, setSlideIndex] = useState(0);
  const [notesOpen, setNotesOpen] = useState(true);
  const [presenting, setPresenting] = useState<{ start: number; rehearse: boolean } | null>(null);
  const [citing, setCiting] = useState<{ left: number; top: number; range: { from: number; to: number } | null; offset?: number; nodeId: string | null } | null>(null);
  const clip = useRef<PageNode[] | null>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [brief, setBrief] = useState<Brief | null | undefined>(host.brief ? undefined : null);
  const [pending, setPending] = useState<Array<HostProposal<PageOp>>>([]);
  const [reviewer, setReviewer] = useState<{ running: boolean; message: string | null; on: boolean; model: Array<{ text: string; nodeId?: string }> }>({ running: false, message: null, on: false, model: [] });
  const [activeComment, setActiveComment] = useState<number | null>(null);
  const pendingAction = useRef<((editor: Editor) => void) | null>(null);
  const briefRef = useRef<{ title: string; summary: string; requirements: Brief['requirements']; sources: Brief['sources'] } | null>(null);
  const [layoutDiag, setLayoutDiag] = useState<Diagnostic[]>([]);
  const [toast, setToast] = useState<{ text: string; undo?: boolean } | null>(null);
  const [notice, setNotice] = useState<Omit<ShellNotice, 'onDismiss'> | null>(null);
  const [tick, setTick] = useState(0);
  const [dropHint, setDropHint] = useState<DropHint>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [sizeBadge, setSizeBadge] = useState<{ left: number; top: number; text: string } | null>(null);
  const panel: PanelId | null = panelOpen ? panelTab : null;
  const setPanel = useCallback((p: PanelId | null) => {
    if (p) {
      setPanelTab(p);
      setPanelOpen(true);
    } else setPanelOpen(false);
  }, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const session = useRef<{ id: string; group: string; lastRev: number; content: RichText | null; timer: number } | null>(null);
  const flip = useRef<Map<string, DOMRect> | null>(null);
  // Suggestions are previewed in the page: rewritten text shows its edits like tracked changes.
  const reviewed = useMemo(() => (proposal && review ? reviewView(proposal.review, review.decisions, review.focus) : null), [proposal, review]);
  const viewDoc = reviewed?.doc ?? doc;
  const store = useMemo(() => createViewStore({ doc: initial, editing: null, proposed: new Set(), dragging: null }), [initial]);

  useLayoutEffect(() => {
    store.set({ doc: viewDoc, editing: sel.kind === 'text' ? sel.id : null, proposed: reviewed?.proposed ?? new Set() });
  }, [store, viewDoc, sel, reviewed]);
  /** G1 · DaFellow's change written in place and marked, one change at a time; nothing is final until you decide. */
  const openProposal = useCallback((p: Opening) => {
    const r = pageReview(docRef.current, p.tx, nodeLabel);
    if (!r) return false;
    setDecided(null);
    setProposal({ ...p, review: r });
    setReview(startReview(r.changes));
    return true;
  }, [docRef]);
  const closeProposal = useCallback(() => { setProposal(null); setReview(null); }, []);

  // Context from the host: the assessment brief and suggestions prepared while the editor was closed.
  useEffect(() => {
    let live = true;
    void host.brief?.().then((b) => {
      if (!live) return;
      setBrief(b);
      briefRef.current = b ? { title: b.title, summary: b.summary, requirements: b.requirements, sources: b.sources } : null;
    }, () => live && setBrief(null));
    void host.proposals?.list().then((list) => live && setPending(list.filter((p) => p.status === 'pending')));
    return () => {
      live = false;
    };
  }, [host]);
  // A suggestion can arrive while the file is open (DaFellow working beside you or in the cloud). Proposals send no
  // document events, so look again when the window comes back and every few seconds while it is shown.
  useEffect(() => {
    const list = host.proposals?.list;
    if (!list) return;
    const look = () => {
      if (document.visibilityState !== 'visible') return;
      void list().then((all) => {
        const next = all.filter((p) => p.status === 'pending');
        setPending((was) => (was.length === next.length && was.every((p, i) => p.id === next[i]!.id) ? was : next));
      }, () => {});
    };
    const timer = setInterval(look, 5000);
    window.addEventListener('focus', look);
    return () => { clearInterval(timer); window.removeEventListener('focus', look); };
  }, [host]);

  /* ------------------------------------------------------------- geometry */

  const elOf = useCallback((id: string) => pagesRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`) ?? null, []);
  const boxOf = useCallback((id: string): Box | null => {
    const el = elOf(id), canvas = canvasRef.current;
    if (!el || !canvas) return null;
    const r = el.getBoundingClientRect(), c = canvas.getBoundingClientRect();
    return { left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height };
  }, [elOf]);
  const toCanvas = useCallback((r: DOMRect): Box => {
    const c = canvasRef.current!.getBoundingClientRect();
    return { left: r.left - c.left, top: r.top - c.top, width: r.width, height: r.height };
  }, []);

  // Zoom follows the available width (panel, docked DaFellow, window) until the student picks a zoom.
  const autoZoom = useRef(true);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let width = -1, height = -1;
    const ro = new ResizeObserver(() => {
      if (autoZoom.current && (el.clientWidth !== width || el.clientHeight !== height)) fitRef.current();
      width = el.clientWidth;
      height = el.clientHeight;
      setTick((t) => t + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (flip.current && pagesRef.current) {
      playFlip(pagesRef.current, flip.current, zoom);
      flip.current = null;
    }
    setTick((t) => t + 1);
  }, [doc, zoom, sel, proposal]);

  /* ---------------------------------------------------------------- commits */

  /** Commit, keeping an open text session's expected revision current for our own changes. */
  const track = useCallback(
    (ops: PageOp[], options: Parameters<typeof commit>[1] = {}) => {
      const result = commit(ops, options);
      const s = session.current;
      if (result.ok && s && result.changed.includes(s.id) && !ops.every((o) => o.op === 'setText')) s.lastRev = result.doc.revs[s.id] ?? s.lastRev;
      return result;
    },
    [commit],
  );

  const structural = useCallback(
    (ops: PageOp[], options: Parameters<typeof commit>[1] = {}) => {
      if (pagesRef.current) flip.current = captureRects(pagesRef.current);
      const result = track(ops, options);
      if (!result.ok) {
        flip.current = null;
        setToast({ text: result.diagnostics[0]?.message ?? 'That change is not possible here.' });
      }
      return result;
    },
    [track],
  );

  const flushText = useCallback(() => {
    const s = session.current;
    if (!s?.content) return;
    window.clearTimeout(s.timer);
    const content = s.content;
    s.content = null;
    let result = commit([{ op: 'setText', id: s.id, content }], { group: s.group, label: 'Typing', expect: { [s.id]: s.lastRev } });
    if (!result.ok && result.reason === 'stale') {
      // Someone else changed this box while you typed. Your words win; say so.
      result = commit([{ op: 'setText', id: s.id, content }], { group: s.group, label: 'Typing' });
      setToast({ text: 'This text changed elsewhere while you typed. Your version was kept.', undo: true });
    }
    if (result.ok) s.lastRev = result.doc.revs[s.id] ?? s.lastRev;
  }, [commit]);

  const startEditing = useCallback((id: string, caret: Caret = 'end') => {
    const node = docRef.current.nodes[id];
    if (!node || node.type !== 'text') return;
    if (node.locked) {
      setSel({ kind: 'node', id });
      setToast({ text: 'This text is locked. Unlock it from the toolbar to edit.' });
      return;
    }
    if (session.current && session.current.id !== id) flushText();
    session.current = { id, group: `text-${id}-${Date.now().toString(36)}`, lastRev: docRef.current.revs[id] ?? 0, content: null, timer: 0 };
    setTextSel(null);
    setSel({ kind: 'text', id, caret });
  }, [docRef, flushText]);

  const endEditing = useCallback((next: Sel) => {
    flushText();
    session.current = null;
    editorRef.current = null;
    setTextSel(null);
    setSel(next);
  }, [flushText]);

  const renderEditorRef = useRef<(id: string, className: string, style: CSSProperties) => React.ReactNode>(() => null);
  renderEditorRef.current = (id, className, style) => {
    const node = docRef.current.nodes[id];
    const s = selRef.current;
    if (node?.type !== 'text' || s.kind !== 'text') return null;
    return (
      <TextEditor
        key={session.current?.group ?? id}
        id={id}
        content={node.content}
        className={className}
        style={style}
        {...(node.placeholder ? { placeholder: node.placeholder } : {})}
        {...(s.caret ? { caret: s.caret } : {})}
        onReady={(editor) => {
          editorRef.current = editor;
          const action = pendingAction.current;
          pendingAction.current = null;
          if (action) requestAnimationFrame(() => !editor.isDestroyed && action(editor));
        }}
        onChange={(content) => {
          const sess = session.current;
          if (!sess || sess.id !== id) return;
          sess.content = content;
          window.clearTimeout(sess.timer);
          sess.timer = window.setTimeout(flushText, 700);
        }}
        onExit={(reason) => {
          if (reason === 'escape') endEditing({ kind: 'node', id });
          else if (session.current?.id === id && !assistRef.current && companionMode.current !== 'ask') endEditing(selRef.current.kind === 'text' && selRef.current.id === id ? { kind: 'none' } : selRef.current);
        }}
        onSelection={(info, editor) => {
          setTextSel(info.empty ? null : info);
          setMarks({ bold: editor.isActive('bold'), italic: editor.isActive('italic'), underline: editor.isActive('underline'), strike: editor.isActive('strike'), subscript: editor.isActive('subscript'), superscript: editor.isActive('superscript') });
          const attrs = editor.getAttributes('textStyle');
          setTextAttrs({ font: (attrs.font as string | null) ?? null, size: (attrs.size as number | null) ?? null });
          // Tell the host what the student is pointing at, so its DaFellow pane can use it as context.
          if (host.onSelection) {
            if (info.empty) host.onSelection(null);
            else {
              const pm = editor.state.doc, text = flatten(pm).text;
              const start = toOffset(pm, info.from), end = toOffset(pm, info.to);
              const current = docRef.current;
              host.onSelection({ anchor: { documentId: current.id, revision: current.revision, target: { kind: 'text', nodeId: id, start, end, quote: text.slice(start, end) } }, quote: text.slice(start, end), before: text.slice(Math.max(0, start - 600), start), after: text.slice(end, end + 600) });
            }
          }
        }}
      />
    );
  };
  const renderEditor = useCallback((id: string, className: string, style: CSSProperties) => renderEditorRef.current(id, className, style), []);
  const assistRef = useRef(assist);
  assistRef.current = assist;

  /* ------------------------------------------------------------ pagination */

  // Opening a document never changes it: automatic pagination follows edits only.
  // Overflow found on open is reported by the design check with a one-click fix.
  const continueOnNextPage = useCallback((pageId?: string) => {
    const root = pagesRef.current;
    if (!root) return false;
    const current = docRef.current;
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('section.dfp-page'))) {
      if (pageId && el.dataset.id !== pageId) continue;
      const m = measurePage(el, current);
      const ops = m && paginateOps(current, m.page);
      if (ops) return structural(ops, { merge: !pageId, actor: { kind: 'system', reason: 'pagination' }, label: 'Continue on next page' }).ok;
    }
    return false;
  }, [docRef, structural]);

  useEffect(() => {
    if (sel.kind === 'text' || proposal) return;
    const edited = doc.revision > initial.revision;
    const frame = requestAnimationFrame(() => {
      const root = pagesRef.current;
      if (!root) return;
      const current = docRef.current;
      const pages: ReturnType<typeof measurePage>[] = [];
      root.querySelectorAll<HTMLElement>('section.dfp-page').forEach((el) => pages.push(measurePage(el, current)));
      const measured = pages.filter((p): p is NonNullable<typeof p> => !!p);
      if (edited && continueOnNextPage()) return;
      setLayoutDiag(layoutChecks(current, measured.map((m) => m.page), measured.flatMap((m) => m.boxes)));
    });
    return () => cancelAnimationFrame(frame);
  }, [doc, sel.kind, proposal, docRef, continueOnNextPage, initial.revision]);

  const checks = useMemo(() => [...designChecks(doc), ...layoutDiag], [doc, layoutDiag]);
  const problemCount = checks.filter((c) => c.severity !== 'info').length;

  /* --------------------------------------------------------------- anchors */

  /** Canvas box of an editor range, read live so it follows scrolling and edits. */
  const rangeBox = useCallback((from: number, to: number): Box | null => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed || !canvasRef.current) return null;
    try {
      const a = ed.view.coordsAtPos(Math.min(from, ed.state.doc.content.size)), b = ed.view.coordsAtPos(Math.min(to, ed.state.doc.content.size));
      const left = Math.min(a.left, b.left), right = Math.max(a.right, b.right), top = Math.min(a.top, b.top), bottom = Math.max(a.bottom, b.bottom);
      return toCanvas(new DOMRect(left, top, Math.max(1, right - left), bottom - top));
    } catch {
      return null;
    }
  }, [toCanvas]);

  const textAnchor = useCallback((): { anchor: Anchor; quote: string; before: string; after: string; box: Box; range: { from: number; to: number } } | null => {
    const editor = editorRef.current, s = selRef.current;
    if (!editor || s.kind !== 'text' || editor.state.selection.empty) return null;
    flushText();
    const { from, to } = editor.state.selection;
    const pm = editor.state.doc;
    const start = toOffset(pm, from), end = toOffset(pm, to);
    const text = flatten(pm).text;
    const current = docRef.current;
    return {
      anchor: { documentId: current.id, revision: current.revision, target: { kind: 'text', nodeId: s.id, start, end, quote: text.slice(start, end) } },
      quote: text.slice(start, end),
      before: text.slice(Math.max(0, start - 400), start),
      after: text.slice(end, end + 400),
      box: rangeBox(from, to) ?? { left: 0, top: 0, width: 1, height: 1 },
      range: { from, to },
    };
  }, [docRef, flushText, rangeBox]);

  const pin = useCallback((on: boolean) => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    const { from, to } = editor.state.selection;
    editor.view.dispatch(editor.state.tr.setMeta(pinnedKey, on ? { from, to } : null));
  }, []);

  const closeAssist = useCallback(() => {
    pin(false);
    setAssist(null);
  }, [pin]);

  const runQuick = useCallback(
    async (command: QuickCommand, tone?: string, given?: ReturnType<typeof textAnchor>) => {
      const a = given ?? textAnchor();
      if (!a) return;
      if (!host.agent?.quick) {
        if(host.agent?.prepare){const instruction=({improve:'Improve this writing',grammar:'Fix spelling and grammar in this selection',shorten:'Make this selection shorter',longer:'Expand this selection',simplify:'Simplify the language in this selection',rewrite:'Rewrite this selection',tone:`Change this selection to a ${tone ?? 'clear'} tone`})[command];const outcome=await prepareFor(a,instruction);setToast({text:outcome.message});return;}
        setToast({ text: 'DaFellow is not available here.' });
        return;
      }
      pin(true);
      setAssist({ anchor: a.anchor, quote: a.quote, box: a.box, range: a.range, note: null, working: true });
      const target0 = a.anchor.target as Extract<Anchor['target'], { kind: 'text' }>;
      const context = contextPacket(docRef.current, { tier: 'quick', instruction: command, selection: { nodeId: target0.nodeId, quote: a.quote, before: a.before, after: a.after }, brief: briefRef.current });
      if (context.status !== 'ok') {
        setAssist((s) => (s ? { ...s, working: false, note: context.problem?.message ?? 'This selection is too large for a quick edit.' } : s));
        return;
      }
      const reply = await host.agent.quick!({ command, ...(tone ? { tone } : {}), anchor: a.anchor, text: a.quote, before: a.before, after: a.after, context });
      if ('error' in reply) {
        setAssist((s) => (s ? { ...s, working: false, note: reply.error } : s));
        return;
      }
      const target = a.anchor.target as Extract<Anchor['target'], { kind: 'text' }>;
      const current = docRef.current;
      const tx = transaction(current, [{ op: 'replaceText', id: target.nodeId, start: target.start, end: target.end, quote: target.quote, text: reply.text }], {
        expect: { [target.nodeId]: current.revs[target.nodeId] ?? 0 },
        actor: { kind: 'agent', taskId: 'quick-action', runId: `${command}-${Date.now().toString(36)}` },
        label: quickTitles[command],
      });
      const preview = applyTransaction(current, tx);
      if (!preview.ok) {
        setAssist((s) => (s ? { ...s, working: false, note: 'The text changed before DaFellow finished. Select it again.' } : s));
        return;
      }
      pin(false);
      setAssist(null);
      endEditing({ kind: 'node', id: target.nodeId });
      openProposal({
        tx, preview: preview.doc, changed: preview.changed, title: tone ? `${tone} tone` : quickTitles[command], before: a.quote, after: reply.text, focus: target.nodeId,
        ...(reply.explanation ? { explanation: reply.explanation } : {}),
        retry: () => {
          closeProposal();
          startEditing(target.nodeId, 'end');
          void runQuick(command, tone, a);
        },
      });
    },
    [docRef, endEditing, host.agent, pin, startEditing, textAnchor],
  );

  /** Keep all / Undo all: every change still to go, at once (the rest stay as decided). */
  const decide = useCallback((accept: boolean) => setReview((r) => (r ? reviewReduce(r, { type: accept ? 'keepAll' : 'undoAll' }) : r)), []);

  /** Open a suggestion the host kept for review: preview it in place with a before/after diff. */
  const reviewSuggestion = useCallback(
    (id: string) => {
      const hp = pending.find((p) => p.id === id);
      if (!hp) return;
      if (selRef.current.kind === 'text') endEditing({ kind: 'none' });
      const current = docRef.current;
      const preview = applyTransaction(current, hp.tx);
      if (!preview.ok) {
        host.proposals?.resolve?.(id, 'stale');
        setPending((list) => list.filter((x) => x.id !== id));
        setToast({ text: 'That suggestion no longer fits: the text changed after DaFellow read it.' });
        return;
      }
      const textId = preview.changed.find((c) => current.nodes[c]?.type === 'text' && preview.doc.nodes[c]?.type === 'text');
      const before = textId ? plainText((current.nodes[textId] as Extract<PageNode, { type: 'text' }>).content) : undefined;
      const after = textId ? plainText((preview.doc.nodes[textId] as Extract<PageNode, { type: 'text' }>).content) : undefined;
      const focus = textId ?? preview.changed.find((c) => preview.doc.nodes[c]) ?? '';
      openProposal({ tx: hp.tx, preview: preview.doc, changed: preview.changed, title: hp.tx.label ?? 'Suggested change', explanation: hp.explanation, focus, hostId: id, ...(before !== undefined && after !== undefined ? { before, after } : {}) });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docRef, endEditing, host.proposals, pending],
  );

  /* ------------------------------------------------- review · board 28 G1–G9 */

  // Something new from DaFellow is written into the page at once, marked, while you aren't typing (G1). A selection
  // you sent to DaFellow stays highlighted while you're in its box (F5); that isn't typing, so the changes still come.
  const [pageFocused, setPageFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setPageFocused(true), off = () => setPageFocused(false);
    window.addEventListener('focus', on);
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('focus', on); window.removeEventListener('blur', off); };
  }, []);
  useEffect(() => {
    if (proposal || !pending.length || (sel.kind === 'text' && pageFocused) || assist || presenting) return;
    reviewSuggestion(pending[0]!.id);
  }, [pending, proposal, sel.kind, pageFocused, assist, presenting, reviewSuggestion]);

  const decidedRef = useRef(decided);
  decidedRef.current = decided;
  /** G5 · Undo on the fellow's line: the page as it was before DaFellow's change, while nothing else has changed. */
  const revertDecided = useCallback(() => {
    const d = decidedRef.current;
    setDecided(null);
    if (!d?.revert?.length) return;
    if (docRef.current.revision !== d.revision) { setToast({ text: 'The page changed since, so that can’t be put back in one go. Undo goes back a step at a time.' }); return; }
    const ok = structural(d.revert, { label: 'Put back what you had' }).ok;
    setToast({ text: ok ? 'Back to what you had before DaFellow’s change.' : 'That can’t be put back now: the page changed since.', ...(ok ? { undo: true } : {}) });
  }, [docRef, structural]);
  const reviewAct = useCallback((a: ReviewAction) => {
    if (a.type === 'revert') return revertDecided();
    setReview((r) => (r ? reviewReduce(r, a) : r));
  }, [revertDecided]);
  useReviewKeys(!!proposal && !!review, reviewAct, review?.focus ?? null);

  // Every change decided: keep the proposal (or not) with the host, then write back what you undid, exactly.
  const finishing = useRef<string | null>(null);
  useEffect(() => {
    const p = proposal, r = review;
    if (!p || !r || !reviewCounts(r).finished || finishing.current === p.tx.id) return;
    finishing.current = p.tx.id;
    void finishReview(p, r).finally(() => { finishing.current = null; });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposal, review]);
  async function finishReview(p: Proposal, r: ReviewState) {
    const kept = p.review.changes.some((c) => r.decisions[c.id] === 'kept');
    const title = reviewTitle(p.review);
    if (p.hostId && host.proposals?.decide) {
      const hostId = p.hostId;
      const result = await host.proposals.decide(hostId, kept)
        .catch((e: unknown) => ({ ok: false as const, reason: 'unreachable', diagnostics: [{ code: 'host', severity: 'error' as const, message: e instanceof Error ? e.message : 'DaFellow did not answer.' }] }));
      setPending((list) => list.filter((x) => x.id !== hostId));
      if (kept && !result.ok) {
        closeProposal();
        setNotice({ tone: 'error', text: 'Not kept.', detail: result.reason === 'stale' ? 'That part changed after DaFellow read it. Ask again for a fresh change.' : result.diagnostics[0]?.message ?? result.reason });
        return;
      }
      if (kept && result.ok) {
        if (host.load) state.adopt(await host.load());
        // A host that sends changes as events: wait for the kept version before writing anything back over it.
        for (let i = 0; i < 30 && docRef.current.revision < result.revision; i++) await new Promise((done) => setTimeout(done, 100));
      }
    } else if (kept) {
      const applied = structural(p.tx.ops, { expect: p.tx.expect, actor: p.tx.actor, label: p.tx.label ?? p.title });
      if (p.hostId) { host.proposals?.resolve?.(p.hostId, applied.ok ? 'accepted' : 'stale'); setPending((list) => list.filter((x) => x.id !== p.hostId)); }
      if (!applied.ok) { closeProposal(); setToast({ text: 'That part changed after DaFellow read it. Ask again to get a fresh suggestion.' }); return; }
    } else if (p.hostId) {
      host.proposals?.resolve?.(p.hostId, 'rejected');
      setPending((list) => list.filter((x) => x.id !== p.hostId));
    }
    const back = kept ? undoTransaction(p.review, r.decisions, docRef.current) : null;
    const wroteBack = back ? structural(back.ops, { label: 'Put back your words' }).ok : true;
    closeProposal();
    if (!wroteBack) setToast({ text: 'Some of your words couldn’t be put back. Undo goes back a step.' });
    setDecided({ title, state: r, revision: docRef.current.revision, revert: kept && wroteBack ? revertOps(p.review, r.decisions) : null });
  }
  // The fellow says it once; the line goes when you carry on writing, or after a while.
  useEffect(() => {
    if (!decided) return;
    const t = setTimeout(() => setDecided(null), 20000);
    return () => clearTimeout(t);
  }, [decided]);
  useEffect(() => { if (decidedRef.current && doc.revision !== decidedRef.current.revision) setDecided(null); }, [doc.revision]);

  // DaFellow's composer holds the controls (count, ‹ 1 of 3 ›, Undo all, Keep all) and, docked, the list. Its clicks
  // come back here; without it the page shows the same line itself.
  const port = host.review;
  const [hostHolds, setHostHolds] = useState(false);
  const actRef = useRef(reviewAct);
  actRef.current = reviewAct;
  useEffect(() => {
    if (!port) return;
    const off = port.listen((documentId, action) => { if (documentId === docRef.current.id) actRef.current(action); });
    setHostHolds(!!off);
    return () => { off?.(); port.report(null); };
  }, [port, docRef]);
  useEffect(() => {
    if (!port) return;
    const id = docRef.current.id;
    if (proposal && review) port.report(hostReview(id, reviewTitle(proposal.review), review));
    else if (decided) {
      const o = reviewOutcome(decided.state);
      const { undone: _undone, ...rest } = decided.state;
      port.report(hostReview(id, decided.title, { ...rest, focus: null }, { kept: o.kept, total: o.total, undone: o.undone, revertible: !!decided.revert?.length }));
    } else port.report(null);
  }, [port, proposal, review, decided, docRef]);

  /** Hand an exact text selection (and optional words) to the host's DaFellow draft; report what actually arrived. */
  const prepareFor = async (a: { anchor: Anchor; quote: string }, text?: string): Promise<AskOutcome> => {
    if (!host.agent?.prepare) return { status: 'refused', message: 'DaFellow is not available here.' };
    const target = a.anchor.target as Extract<Anchor['target'], { kind: 'text' }>;
    const result = await host.agent.prepare({ anchor: a.anchor, quote: a.quote, nodeRevisions: { [target.nodeId]: docRef.current.revs[target.nodeId] ?? 0 }, ...(text ? { text } : {}) })
      .catch((e: unknown) => ({ ok: false as const, reason: e instanceof Error ? e.message : 'DaFellow did not answer.' }));
    if (!result.ok) return { status: 'refused', message: `Not added: ${result.reason}` };
    if (text && result.delivered !== 'selection_and_text') return { status: 'partial', message: 'Only your selection was attached to DaFellow’s draft; this app cannot pass your words yet. Paste them into DaFellow’s composer. Nothing was sent.' };
    return { status: 'delivered', message: result.note ?? 'In DaFellow’s draft. Nothing is sent until you send it.' };
  };
  /**
   * Board 28 G2–G3 (DaFellow): its one companion comes here. With words (Rewrite, Shorten…) they're already in its
   * composer for you to send; without, it greets you and offers what it can do with the selection. The highlight
   * stays until you come back to the page.
   */
  const companionMode = useRef<'toolbar' | 'ask' | null>(null);
  const [asking, setAsking] = useState(false);
  const viewBox = (from: number, to: number) => {
    const ed = editorRef.current;
    if (!ed || ed.isDestroyed) return null;
    try {
      const p = ed.view.coordsAtPos(Math.min(from, ed.state.doc.content.size)), q = ed.view.coordsAtPos(Math.min(to, ed.state.doc.content.size));
      const left = Math.min(p.left, q.left), right = Math.max(p.right, q.right), top = Math.min(p.top, q.top), bottom = Math.max(p.bottom, q.bottom);
      return { x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
    } catch { return null; }
  };
  const askHere = async (a: NonNullable<ReturnType<typeof textAnchor>>, words?: string) => {
    // Measured and pinned before the host takes focus: leaving the page would otherwise end the edit and the highlight.
    const box = viewBox(a.range.from, a.range.to), present = host.agent?.companion;
    const release = () => { window.removeEventListener('pointerdown', release, true); window.removeEventListener('focus', release); pin(false); companionMode.current = null; setAsking(false); };
    if (present && box) { companionMode.current = 'ask'; setAsking(true); pin(true); }
    const outcome = await prepareFor(a, words);
    if (outcome.status === 'refused') { release(); setNotice({ tone: 'error', text: 'Not added to DaFellow.', detail: outcome.message }); return; }
    if (!present || !box) { setToast({ text: outcome.message }); return; }
    const target = a.anchor.target as Extract<Anchor['target'], { kind: 'text' }>;
    const role = (docRef.current.nodes[target.nodeId] as { role?: string } | undefined)?.role ?? '';
    const where = /^(display|title)$/.test(role) ? 'in this title' : /heading/.test(role) ? 'in this heading' : role === 'quote' ? 'in this quote' : 'here';
    const brief = briefRef.current?.title;
    await present({
      mode: 'ask',
      anchor: box,
      greeting: { title: `Hi! What should I change ${where}?`, ...(brief ? { detail: `From your ${brief.length > 120 ? `${brief.slice(0, 119)}…` : brief} brief` } : {}) },
      placeholder: 'Tell DaFellow what to change…',
      options: words ? [] : askOptions,
    }).catch(() => undefined);
    // Coming back to the page (a click, or focus returning) lets the highlight go.
    window.addEventListener('pointerdown', release, true);
    window.addEventListener('focus', release);
  };
  const onPill = useCallback(
    async (command: PillCommand) => {
      const a = textAnchor();
      if (!a) return;
      // Under DaFellow (it prepares its composer, it doesn't edit text itself): every DaFellow action on a selection
      // opens the one composer right here. "Add to DaFellow" still just attaches the quote.
      if (host.agent?.companion && host.agent.prepare && !host.agent.instruct && !host.agent.quick && command !== 'chat') return askHere(a, askWords[command]);
      if (command === 'rewrite') return runQuick('rewrite', undefined, a);
      if (command === 'shorten') return runQuick('shorten', undefined, a);
      if (command === 'chat') {
        void prepareFor(a).then((outcome) => {
          if (outcome.status === 'refused') setNotice({ tone: 'error', text: 'Not added to DaFellow.', detail: outcome.message });
          else setToast({ text: outcome.message });
        });
        return;
      }
      if((command==='explain' && !host.agent?.explain || command==='evidence' && !host.agent?.findEvidence) && host.agent?.prepare){const outcome=await prepareFor(a,command==='explain' ? 'Explain this selection using the available context.' : 'Find evidence for this selection in my selected course sources. Identify missing sources explicitly.');setToast({text:outcome.message});return;}
      // Under DaFellow there is one composer (platform board 28): the selection goes into it as the quote and the
      // host opens it where its fellow stands. The box over the text is only for hosts that edit text themselves.
      if (command === 'edit' && !host.agent?.instruct && !host.agent?.quick && host.agent?.prepare) {
        const outcome = await prepareFor(a);
        if (outcome.status === 'refused') setNotice({ tone: 'error', text: 'Not added to DaFellow.', detail: outcome.message });
        return;
      }
      pin(true);
      if (command === 'edit') return setAssist({ anchor: a.anchor, quote: a.quote, box: a.box, range: a.range, note: null, working: false });
      setAssist({ anchor: a.anchor, quote: a.quote, box: a.box, range: a.range, note: null, working: true });
      if (command === 'evidence') {
        const reply = host.agent?.findEvidence ? await host.agent.findEvidence(a.anchor, a.quote) : { message: 'Evidence search needs your course sources, which aren’t available here.' };
        setAssist((s) => (s ? { ...s, working: false, note: reply.message, evidence: 'results' in reply ? reply.results : undefined } : s));
        return;
      }
      const reply = host.agent?.explain ? await host.agent.explain(a.anchor, a.quote) : { message: 'Explanations need DaFellow’s model, which isn’t connected here.' };
      setAssist((s) => (s ? { ...s, working: false, note: reply.message } : s));
    },
    [host.agent, pin, runQuick, textAnchor],
  );

  const onAssistChoice = useCallback(
    (choice: AssistChoice) => {
      const a = assist;
      if (!a) return;
      const given = { anchor: a.anchor, quote: a.quote, box: a.box, range: a.range ?? { from: 0, to: 0 }, before: '', after: '' };
      if (choice.kind === 'quick') void runQuick(choice.command, undefined, given);
      else if (choice.kind === 'tone') void runQuick('tone', choice.tone, given);
      else void onPill(choice.kind === 'evidence' ? 'evidence' : 'explain');
    },
    [assist, onPill, runQuick],
  );

  const onInstruction = useCallback(
    async (instruction: string) => {
      const a = assist;
      if (!a) return;
      if (!host.agent?.instruct) {
        if(host.agent?.prepare){const outcome=await prepareFor(a,instruction);if(outcome.status==='delivered'){pin(false);setAssist(null);setToast({text:outcome.message});}else setAssist({...a,note:outcome.message});return;}
        setAssist({ ...a, note: 'DaFellow is not available here. Your words are kept.' });
        return;
      }
      setAssist({ ...a, working: true });
      const reply = await host.agent.instruct(instruction, a.anchor, docRef.current);
      if ('error' in reply || 'message' in reply) {
        setAssist({ ...a, working: false, note: 'error' in reply ? reply.error : reply.message });
        return;
      }
      const preview = applyTransaction(docRef.current, reply.tx);
      if (!preview.ok) {
        setAssist({ ...a, working: false, note: 'DaFellow’s change no longer fits this document. Try again.' });
        return;
      }
      pin(false);
      setAssist(null);
      const target = a.anchor.target;
      endEditing(target.kind === 'text' ? { kind: 'node', id: target.nodeId } : { kind: 'none' });
      openProposal({ tx: reply.tx, preview: preview.doc, changed: preview.changed, title: 'Suggested change', explanation: reply.explanation, focus: preview.changed[0] ?? '' });
    },
    [assist, docRef, endEditing, host.agent, pin],
  );

  /* -------------------------------------------------------- object actions */

  const selected = sel.kind !== 'none' ? viewDoc.nodes[sel.id] : undefined;
  const selectedId = sel.kind !== 'none' ? sel.id : null;
  const isPage = (id: string) => parentOf(docRef.current, id) === PAGES;

  const remove = useCallback((id: string) => {
    const d = docRef.current;
    if (isPage(id) && d.pages.length === 1) return setToast({ text: 'A document needs at least one page.' });
    const parent = parentOf(d, id);
    const siblings = parent ? childrenOf(d, parent) : [];
    const next = siblings[siblings.indexOf(id) + 1] ?? siblings[siblings.indexOf(id) - 1];
    const result = structural([{ op: 'remove', id }], { label: 'Delete' });
    if (result.ok) {
      setSel(next && !isPage(next) ? { kind: 'node', id: next } : { kind: 'none' });
      setToast({ text: `Deleted ${nodeLabel(d.nodes[id]).toLowerCase()}.`, undo: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docRef, structural]);

  const update = useCallback((id: string, set: Record<string, unknown>, label: string, group?: string) => {
    track([{ op: 'update', id, set }], { label, ...(group ? { group } : {}) });
  }, [track]);

  const insert = useCallback(
    (kind: InsertKind | 'page', image?: { src: string; alt: string }) => {
      const d = docRef.current;
      const anchorId = selectedId && !isPage(selectedId) ? selectedId : null;
      const pageId = anchorId ? ancestors(d, anchorId).at(-1) ?? d.pages[0]! : (selectedId && isPage(selectedId) ? selectedId : d.pages[0]!);
      if (kind === 'page') {
        const { ops, pageId: created } = insertPageOps(d, pageId);
        const r = structural(ops, { label: 'New page' });
        if (r.ok) {
          setSel({ kind: 'node', id: created });
          requestAnimationFrame(() => elOf(created)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        }
        return;
      }
      const { nodes, focus } = buildInsert(kind, image);
      let parent: string, index: number;
      if (anchorId) {
        parent = parentOf(d, anchorId)!;
        index = childrenOf(d, parent).indexOf(anchorId) + 1;
      } else {
        parent = pageId;
        const page = d.nodes[pageId] as FrameNode;
        const footerAt = page.children.findIndex((c) => (d.nodes[c] as FrameNode | undefined)?.role === 'footer' && !d.nodes[c]!.style.pin);
        index = footerAt >= 0 ? footerAt : page.children.length;
      }
      const parentNode = d.nodes[parent];
      if (parentNode?.type === 'frame' && parentNode.layout.type === 'free') nodes[0]!.style = { ...nodes[0]!.style, pin: { left: 40, top: 40, width: 320 } };
      const r = structural([{ op: 'insert', parent, index, nodes }], { label: `Add ${kind}` });
      if (!r.ok) return;
      if (focus) requestAnimationFrame(() => startEditing(focus, 'end'));
      else setSel({ kind: 'node', id: nodes[0]!.id });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docRef, elOf, selectedId, startEditing, structural],
  );

  /* ------------------------------------------------------------- pointer */

  const drag = useRef<{
    id: string; el: HTMLElement; mode: 'reorder' | 'free'; startX: number; startY: number; active: boolean;
    target: { parent: string; index: number } | null; pin: NonNullable<PageNode['style']['pin']> | null; snap: { dx: number; dy: number };
    base?: { rect: DOMRect; parent: DOMRect; xs: number[]; ys: number[] };
    origin?: DOMRect;
    ghost?: HTMLElement;
    /** Inline values we override during the drag, restored exactly afterwards. */
    saved?: Record<'backgroundColor' | 'zIndex' | 'pointerEvents' | 'transform', string>;
  } | null>(null);

  const dropTarget = useCallback((x: number, y: number, draggedId: string, dragged: DOMRect): { parent: string; index: number; hint: DropHint } | null => {
    const d = docRef.current;
    const stack = document.elementsFromPoint(x, y) as HTMLElement[];
    for (const el of stack) {
      const id = el.dataset?.id;
      if (!id) continue;
      const node = d.nodes[id];
      if (node?.type !== 'frame' || node.layout.type === 'free' || node.locked) continue;
      if (id === draggedId || isDescendant(d, id, draggedId)) continue;
      // Only containers clearly larger than the dragged block can take it in; a card dropped on
      // a same-size card reorders beside it instead of disappearing inside it.
      const r = el.getBoundingClientRect();
      if (id !== parentOf(d, draggedId) && (r.width < dragged.width * 0.8 || r.width * r.height < dragged.width * dragged.height * 1.15)) continue;
      const kids = node.children.filter((c) => c !== draggedId && !d.nodes[c]?.style.pin).map((c) => ({ id: c, el: elOf(c) })).filter((k): k is { id: string; el: HTMLElement } => !!k.el);
      const rects = kids.map((k) => k.el.getBoundingClientRect());
      const horizontal = node.layout.type === 'stack' ? node.layout.direction === 'horizontal' : false;
      let index = 0;
      if (node.layout.type === 'grid') {
        let best = Infinity;
        rects.forEach((r, i) => {
          const dist = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2));
          if (dist < best) {
            best = dist;
            index = x > r.left + r.width / 2 ? i + 1 : i;
          }
        });
      } else {
        index = rects.filter((r) => (horizontal ? r.left + r.width / 2 < x : r.top + r.height / 2 < y)).length;
      }
      // Move indices count positions after the dragged block leaves its old place.
      const without = node.children.filter((c) => c !== draggedId);
      const realIndex = index < kids.length ? without.indexOf(kids[index]!.id) : kids.length ? without.indexOf(kids[kids.length - 1]!.id) + 1 : without.length;
      const container = el.getBoundingClientRect();
      const prev = rects[index - 1], next = rects[index];
      const vertical = node.layout.type === 'grid' || !horizontal;
      let line: DOMRect;
      if (node.layout.type === 'grid') {
        const ref = next ?? prev ?? container;
        const at = next ? next.left - 4 : prev ? prev.right + 4 : container.left + 8;
        line = new DOMRect(at - 1, ref.top, 2.5, ref.height);
      } else if (vertical) {
        const at = prev && next ? (prev.bottom + next.top) / 2 : prev ? prev.bottom + 3 : next ? next.top - 3 : container.top + 8;
        line = new DOMRect(container.left + 6, at - 1, container.width - 12, 2.5);
      } else {
        const at = prev && next ? (prev.right + next.left) / 2 : prev ? prev.right + 3 : next ? next.left - 3 : container.left + 8;
        line = new DOMRect(at - 1, container.top + 4, 2.5, container.height - 8);
      }
      return { parent: id, index: Math.max(0, realIndex), hint: { container: toCanvas(container), line: toCanvas(line), horizontal: node.layout.type !== 'grid' && horizontal ? true : node.layout.type === 'grid' } };
    }
    return null;
  }, [docRef, elOf, toCanvas]);

  const beginDrag = useCallback((e: React.PointerEvent | PointerEvent, id: string) => {
    const el = elOf(id);
    const node = docRef.current.nodes[id];
    if (!el || !node || isPage(id)) return;
    const parent = parentOf(docRef.current, id);
    const parentNode = parent ? docRef.current.nodes[parent] : undefined;
    const free = !!node.style.pin || (parentNode?.type === 'frame' && parentNode.layout.type === 'free');
    drag.current = { id, el, mode: free ? 'free' : 'reorder', startX: e.clientX, startY: e.clientY, active: false, target: null, pin: node.style.pin ?? null, snap: { dx: 0, dy: 0 } };
    const move = (ev: PointerEvent) => {
      const dr = drag.current;
      if (!dr) return;
      const dx = ev.clientX - dr.startX, dy = ev.clientY - dr.startY;
      if (!dr.active) {
        if (Math.hypot(dx, dy) < 4) return;
        if (docRef.current.nodes[dr.id]?.locked) {
          setToast({ text: 'This block is locked. Unlock it to move it.' });
          stop();
          return;
        }
        dr.active = true;
        dr.origin = dr.el.getBoundingClientRect();
        if (dr.mode === 'reorder') {
          // A floating copy follows the pointer above every clipping box; the original stays as a placeholder.
          const ghost = document.createElement('div');
          ghost.className = 'dfs-doc dfp-doc dfs-ghost';
          const o = dr.origin;
          Object.assign(ghost.style, { left: `${o.left}px`, top: `${o.top}px`, width: `${o.width / zoom}px`, height: `${o.height / zoom}px`, zoom: String(zoom) });
          const copy = dr.el.cloneNode(true) as HTMLElement;
          copy.removeAttribute('data-id');
          copy.querySelectorAll('[data-id]').forEach((n) => n.removeAttribute('data-id'));
          Object.assign(copy.style, { position: 'static', margin: '0', width: '100%', height: '100%', flex: 'none', transform: 'none' });
          if (!docRef.current.nodes[dr.id]?.style.fill) copy.style.backgroundColor = 'rgba(255,255,255,0.96)';
          ghost.append(copy);
          document.body.append(ghost);
          dr.ghost = ghost;
        }
        if (dr.mode === 'free') {
          const parentEl = dr.el.parentElement!;
          const pr = parentEl.getBoundingClientRect();
          const xs = [pr.left, pr.left + pr.width / 2, pr.right], ys = [pr.top, pr.top + pr.height / 2, pr.bottom];
          for (const sib of Array.from(parentEl.children) as HTMLElement[]) {
            if (sib === dr.el) continue;
            const r = sib.getBoundingClientRect();
            xs.push(r.left, r.left + r.width / 2, r.right);
            ys.push(r.top, r.top + r.height / 2, r.bottom);
          }
          dr.base = { rect: dr.el.getBoundingClientRect(), parent: pr, xs, ys };
        }
        const st = dr.el.style;
        dr.saved = { backgroundColor: st.backgroundColor, zIndex: st.zIndex, pointerEvents: st.pointerEvents, transform: st.transform };
        dr.el.classList.add(dr.mode === 'reorder' ? 'is-drag-source' : 'is-dragging');
        if (dr.mode === 'free' && !docRef.current.nodes[dr.id]?.style.fill) dr.el.style.backgroundColor = 'rgba(255,255,255,0.94)';
        dr.el.style.zIndex = '30';
        dr.el.style.pointerEvents = 'none';
        store.set({ dragging: dr.id });
      }
      if (dr.mode === 'reorder') {
        if (dr.ghost) dr.ghost.style.transform = `translate(${dx / zoom}px, ${dy / zoom}px) rotate(0.6deg)`;
        const t = dropTarget(ev.clientX, ev.clientY, dr.id, dr.origin!);
        dr.target = t ? { parent: t.parent, index: t.index } : null;
        setDropHint(t?.hint ?? null);
      } else {
        // Free move with snapping to the parent's edges and centre and to siblings.
        const base = dr.base!;
        let nx = base.rect.left + dx, ny = base.rect.top + dy;
        const lines: Guide[] = [];
        const snapAxis = (pos: number, size: number, targets: number[]) => {
          for (const edge of [0, size / 2, size]) for (const t of targets) if (Math.abs(pos + edge - t) < 5) return { pos: t - edge, at: t };
          return null;
        };
        const sx = snapAxis(nx, base.rect.width, base.xs), sy = snapAxis(ny, base.rect.height, base.ys);
        if (sx) {
          nx = sx.pos;
          lines.push(toCanvas(new DOMRect(sx.at, base.parent.top, 1, base.parent.height)));
        }
        if (sy) {
          ny = sy.pos;
          lines.push(toCanvas(new DOMRect(base.parent.left, sy.at, base.parent.width, 1)));
        }
        const tx = (nx - base.rect.left) / zoom, ty = (ny - base.rect.top) / zoom;
        dr.snap = { dx: tx, dy: ty };
        dr.el.style.transform = `translate(${tx}px, ${ty}px)`;
        setGuides(lines);
      }
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const dr = drag.current;
      drag.current = null;
      if (!dr) return;
      dr.el.classList.remove('is-dragging', 'is-drag-source');
      dr.ghost?.remove();
      if (dr.saved) Object.assign(dr.el.style, dr.saved);
      store.set({ dragging: null });
      setDropHint(null);
      setGuides([]);
      return dr;
    };
    const up = () => {
      const dr = stop();
      if (!dr?.active) return;
      if (dr.mode === 'reorder' && dr.target) {
        const d = docRef.current;
        const from = parentOf(d, dr.id);
        if (from === dr.target.parent && from && childrenOf(d, from).indexOf(dr.id) === dr.target.index) return;
        structural([{ op: 'move', id: dr.id, parent: dr.target.parent, index: dr.target.index }], { label: 'Move' });
      } else if (dr.mode === 'free' && (dr.snap.dx || dr.snap.dy)) {
        const p = dr.pin ?? {};
        const next = { ...p };
        if (p.left !== undefined || p.right === undefined) next.left = Math.round((p.left ?? 0) + dr.snap.dx);
        else next.right = Math.round(p.right - dr.snap.dx);
        if (p.top !== undefined || p.bottom === undefined) next.top = Math.round((p.top ?? 0) + dr.snap.dy);
        else next.bottom = Math.round(p.bottom - dr.snap.dy);
        commit([{ op: 'update', id: dr.id, set: { style: { pin: next } } }], { label: 'Move' });
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commit, docRef, dropTarget, elOf, store, structural, toCanvas, zoom]);

  const beginResize = useCallback((e: React.PointerEvent, id: string, handle: 'e' | 's' | 'se') => {
    e.preventDefault();
    e.stopPropagation();
    const el = elOf(id), node = docRef.current.nodes[id];
    if (!el || !node) return;
    if (node.locked) return setToast({ text: 'This block is locked. Unlock it to resize it.' });
    const start = el.getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY;
    const keepRatio = node.type === 'image' || node.type === 'graphic';
    const saved = { width: el.style.width, flex: el.style.flex, height: el.style.height, maxWidth: el.style.maxWidth };
    let w = start.width / zoom, h = start.height / zoom;
    const move = (ev: PointerEvent) => {
      if (handle !== 's') w = Math.max(16, Math.round((start.width + ev.clientX - sx) / zoom));
      if (handle !== 'e') h = Math.max(8, Math.round((start.height + ev.clientY - sy) / zoom));
      if (keepRatio && handle === 'se' && !ev.shiftKey) h = Math.round((w * start.height) / start.width);
      if (handle !== 's') {
        el.style.width = `${w}px`;
        el.style.flex = `0 0 ${w}px`;
        el.style.maxWidth = 'none';
      }
      if (handle !== 'e') el.style.height = `${h}px`;
      const b = toCanvas(el.getBoundingClientRect());
      setSizeBadge({ left: b.left + b.width / 2, top: b.top + b.height, text: `${handle === 's' ? '' : `${w}`}${handle === 'se' ? ' × ' : ''}${handle === 'e' ? '' : `${h}`}` });
      setTick((t) => t + 1);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      Object.assign(el.style, saved);
      setSizeBadge(null);
      const n = docRef.current.nodes[id]!;
      const style: Record<string, unknown> = {};
      if (n.style.pin) style.pin = { ...n.style.pin, ...(handle !== 's' ? { width: w } : {}), ...(handle !== 'e' ? { height: h } : {}) };
      else {
        if (handle !== 's') style.width = w;
        if (handle !== 'e') style.height = h;
      }
      commit([{ op: 'update', id, set: { style } }], { label: 'Resize' });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [commit, docRef, elOf, toCanvas, zoom]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('.dfs-handle, .dfs-grip, .dfs-objbar, .dfs-pill, .dfs-assist, .ek-decide, .dfs-overflow-flag')) return;
      if (proposal) return;
      const el = target.closest<HTMLElement>('[data-id]');
      if (!el || !pagesRef.current?.contains(el)) {
        if (sel.kind === 'text') endEditing({ kind: 'none' });
        else setSel({ kind: 'none' });
        return;
      }
      const id = el.dataset.id!;
      if (sel.kind === 'text' && sel.id === id) return;
      const node = docRef.current.nodes[id];
      if (!node) return;
      if (node.type === 'text' && !node.locked) {
        e.preventDefault();
        if (sel.kind === 'node' && sel.id === id) {
          // A second press on a selected box: drag it, or click to type.
          beginDrag(e, id);
          const up = () => {
            window.removeEventListener('pointerup', up);
            if (!drag.current?.active) startEditing(id, { x: e.clientX, y: e.clientY });
          };
          window.addEventListener('pointerup', up, { once: true });
          return;
        }
        startEditing(id, { x: e.clientX, y: e.clientY });
        return;
      }
      if (isPage(id)) {
        if (sel.kind === 'text') endEditing({ kind: 'node', id });
        else setSel({ kind: 'node', id });
        return;
      }
      e.preventDefault();
      if (sel.kind === 'text') endEditing({ kind: 'node', id });
      else setSel({ kind: 'node', id });
      beginDrag(e, id);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [beginDrag, docRef, endEditing, proposal, sel, startEditing],
  );

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (drag.current?.active) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
    const id = el && pagesRef.current?.contains(el) ? el.dataset.id! : null;
    setHover((h) => (h === id ? h : id));
  }, []);

  /* ------------------------------------------------------------- keyboard */

  const fellowEditRef = useRef<() => void>(() => {});

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        fellowEditRef.current();
        return;
      }
      if (target?.closest('input, textarea, [contenteditable="true"], .dfs-assist, .ek-decide')) return;
      if (proposal) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        const changed = e.shiftKey ? state.redo() : state.undo();
        if (changed === null) setToast({ text: e.shiftKey ? 'Nothing to redo.' : 'Nothing to undo.' });
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        state.redo();
        return;
      }
      if (sel.kind !== 'node') return;
      const id = sel.id;
      const node = docRef.current.nodes[id];
      if (!node) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        const parent = parentOf(docRef.current, id);
        setSel(parent && parent !== PAGES ? { kind: 'node', id: parent } : { kind: 'none' });
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && !isPage(id)) {
        e.preventDefault();
        remove(id);
      } else if (e.key === 'Enter' && node.type === 'text') {
        e.preventDefault();
        startEditing(id, 'end');
      } else if (mod && e.key.toLowerCase() === 'd' && !isPage(id)) {
        e.preventDefault();
        const { ops, newId } = duplicateOps(docRef.current, id);
        if (structural(ops, { label: 'Duplicate' }).ok) setSel({ kind: 'node', id: newId });
      } else if (e.key.startsWith('Arrow')) {
        const parent = parentOf(docRef.current, id);
        const parentNode = parent ? docRef.current.nodes[parent] : undefined;
        if (node.style.pin || (parentNode?.type === 'frame' && parentNode.layout.type === 'free')) {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const p = node.style.pin ?? {};
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          const next = { ...p, ...(p.left !== undefined || p.right === undefined ? { left: (p.left ?? 0) + dx } : { right: (p.right ?? 0) - dx }), ...(p.top !== undefined || p.bottom === undefined ? { top: (p.top ?? 0) + dy } : { bottom: (p.bottom ?? 0) - dy }) };
          commit([{ op: 'update', id, set: { style: { pin: next } } }], { label: 'Nudge', group: `nudge-${id}` });
        } else if (e.altKey && !isPage(id)) {
          e.preventDefault();
          const horizontal = parentNode?.type === 'frame' && ((parentNode.layout.type === 'stack' && parentNode.layout.direction === 'horizontal') || parentNode.layout.type === 'grid');
          const delta = (horizontal ? e.key === 'ArrowRight' || e.key === 'ArrowDown' : e.key === 'ArrowDown') ? 1 : -1;
          const ops = nudgeOps(docRef.current, id, delta as 1 | -1);
          if (ops) structural(ops, { label: 'Move' });
        }
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [commit, docRef, proposal, remove, sel, startEditing, state, structural]);

  // Commit a pending text edit before the window goes away.
  useEffect(() => {
    const save = () => flushText();
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, [flushText]);
  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(t);
  }, [toast]);

  /* --------------------------------------------------------- ribbon commands */

  const textTarget = (): { id: string; editing: boolean } | null =>
    sel.kind === 'text' ? { id: sel.id, editing: true } : sel.kind === 'node' && docRef.current.nodes[sel.id]?.type === 'text' ? { id: sel.id, editing: false } : null;
  const refreshMarks = () => {
    const ed = editorRef.current;
    if (ed && !ed.isDestroyed) setMarks({ bold: ed.isActive('bold'), italic: ed.isActive('italic'), underline: ed.isActive('underline'), strike: ed.isActive('strike'), subscript: ed.isActive('subscript'), superscript: ed.isActive('superscript') });
  };
  /** Formatting a whole selected box (not editing): apply the mark across all of its text. */
  const formatWhole = (id: string, mark: { type: string; attrs?: Record<string, unknown> }, on?: boolean) => {
    const node = docRef.current.nodes[id];
    if (node?.type !== 'text') return;
    const quote = flatten(parseRichText(node.content)).text;
    if (!quote) return;
    const enable = on ?? !allHave(node.content, mark.type);
    track([{ op: 'formatText', id, start: 0, end: quote.length, quote, mark, on: enable }], { label: 'Format' });
  };
  const textSize = (id: string) => resolveTextStyle(docRef.current.nodes[id] as Extract<PageNode, { type: 'text' }>, docRef.current.theme).size ?? 15;
  const withSelection = (fn: (ed: Editor) => void, fallback: (id: string) => void) => {
    const t = textTarget();
    if (!t) return;
    const ed = editorRef.current;
    if (t.editing && ed && !ed.state.selection.empty) fn(ed);
    else fallback(t.id);
  };
  const fellowNeedsText = () => setToast({ text: 'Select the words you want DaFellow to work on, then try again.' });

  /* ------------------------------------------------------------ citations */

  const sources = brief?.sources ?? [];
  const openCite = () => {
    const ed = editorRef.current;
    if (sel.kind === 'text' && ed) {
      const { to } = ed.state.selection;
      const box = rangeBox(to, to);
      // Open below the caret, or above it when the floating composer or the window edge is in the way.
      const scroller = scrollRef.current;
      const below = (box?.top ?? 120) + (box?.height ?? 18) + 10;
      const room = scroller ? scroller.scrollTop + scroller.clientHeight - 150 : Infinity;
      const top = below + 330 > room ? Math.max(8, (box?.top ?? 120) - 340) : below;
      setCiting({ left: Math.max(16, (box?.left ?? 120) - 40), top, range: { from: ed.state.selection.from, to }, offset: toOffset(ed.state.doc, to), nodeId: sel.id });
      return;
    }
    const canvas = canvasRef.current, scroller = scrollRef.current;
    setCiting({ left: Math.max(16, (canvas?.clientWidth ?? 800) / 2 - 190), top: (scroller?.scrollTop ?? 0) + 40, range: null, nodeId: sel.kind === 'node' ? sel.id : null });
  };
  const insertCitation = (ref: Reference, locator: string, quote = '') => {
    const current = docRef.current;
    const style = current.citeStyle ?? 'apa';
    const known = current.refs?.[ref.id];
    const attrs = { sourceId: ref.id, version: ref.courseSource?.version ?? '', quote, locator, label: inText(ref, style, locator) };
    const group = `cite-${Date.now().toString(36)}`;
    if (!known) track([{ op: 'refs', set: { [ref.id]: ref } }], { label: 'Add source', group });
    const ed = editorRef.current;
    const target = citing;
    setCiting(null);
    if (sel.kind === 'text' && ed && !ed.isDestroyed) {
      const at = target?.range?.to ?? ed.state.selection.to;
      ed.chain().focus().insertContentAt(at, [{ type: 'text', text: ' ' }, { type: 'citation', attrs }]).run();
      flushText();
    } else {
      const nodeId = target?.nodeId ?? (sel.kind === 'node' ? sel.id : null);
      const node = nodeId ? docRef.current.nodes[nodeId] : undefined;
      if (node?.type !== 'text') {
        setToast({ text: 'Source saved. Click into the text where the citation goes, then cite it.' });
        return;
      }
      // The editor closed when the picker took focus: insert at the remembered offset, else at the end.
      let content = target?.offset !== undefined && target.nodeId === node.id ? insertInline(node.content, target.offset, [{ type: 'text', text: ' ' }, { type: 'citation', attrs }]) : null;
      if (!content) {
        content = structuredClone(node.content);
        const blocks = content.content ?? [];
        const last = blocks[blocks.length - 1];
        if (last) last.content = [...(last.content ?? []), { type: 'text', text: ' ' }, { type: 'citation', attrs }];
      }
      track([{ op: 'setText', id: node.id, content }], { label: 'Cite', group });
    }
    // Keep an existing reference list current.
    requestAnimationFrame(() => {
      if (!referenceListNode(docRef.current)) return;
      const { ops } = referenceListOps(docRef.current, newNodeId);
      if (ops.length) track(ops, { label: 'Cite', merge: true });
    });
    setToast({ text: `Cited ${ref.title}${referenceListNode(docRef.current) ? '' : '. Add a reference list from References when you are ready.'}` });
  };
  const citationIssues = useMemo(() => (slides ? [] : checkCitations(doc)), [doc, slides]);

  /* ---------------------------------------------------------------- brief */

  const coverage = useMemo(() => (brief ? briefCoverage(doc, brief.requirements) : []), [brief, doc]);

  // Rule comments stay live: they disappear as the student fixes what they point at.
  const comments = useMemo<ReviewComment[]>(() => {
    if (!reviewer.on || !brief || slides) return [];
    const rules = reviewComments(doc, brief.requirements);
    return [...rules, ...reviewer.model.map((c, i) => ({ n: rules.length + i + 1, kind: 'model' as const, text: c.text, ...(c.nodeId ? { nodeId: c.nodeId } : {}) }))];
  }, [reviewer.on, reviewer.model, brief, doc, slides]);

  async function runReviewer() {
    if (!brief) {
      setReviewer((r) => ({ ...r, message: 'Link this document to an assessment first.' }));
      return;
    }
    setPanelTab('review');
    setPanelOpen(true);
    setReviewer({ running: !!host.agent?.checkBrief, message: null, on: true, model: [] });
    if (!host.agent?.checkBrief) return;
    const packet = contextPacket(docRef.current, { tier: 'instruct', instruction: 'Review this document against the brief like a marker. Leave numbered comments anchored to the text; never edit.', brief: briefRef.current });
    if (packet.status !== 'ok') {
      setReviewer({ running: false, message: packet.problem?.message ?? null, on: true, model: [] });
      return;
    }
    const reply = await host.agent.checkBrief(docRef.current, packet);
    setReviewer({ running: false, message: reply.message, on: true, model: reply.comments ?? [] });
  }
  const showComment = (c: ReviewComment) => {
    setActiveComment(c.n);
    setPanelTab('review');
    setPanelOpen(true);
    if (c.nodeId) requestAnimationFrame(() => void elOf(c.nodeId!)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  };

  async function runDesign() {
    if (!host.agent?.design) {
      setToast({ text: 'Layout suggestions run on DaFellow’s model, which isn’t connected here. They arrive as a proposal you can preview.' });
      return;
    }
    const reply = await host.agent.design(docRef.current, selectedId);
    if (!('tx' in reply)) return setToast({ text: 'error' in reply ? reply.error : reply.message });
    const preview = applyTransaction(docRef.current, reply.tx);
    if (preview.ok) openProposal({ tx: reply.tx, preview: preview.doc, changed: preview.changed, title: 'Layout suggestion', explanation: reply.explanation, focus: selectedId ?? preview.changed[0] ?? '' });
  }

  /* ---------------------------------------------------------------- slides */

  const activeSlide = Math.min(slideIndex, Math.max(0, viewDoc.pages.length - 1));
  const slidePage = viewDoc.pages[activeSlide];
  useEffect(() => {
    if (!slides || !selectedId) return;
    const page = isPage(selectedId) ? selectedId : ancestors(docRef.current, selectedId).at(-1);
    const i = page ? docRef.current.pages.indexOf(page) : -1;
    if (i >= 0 && i !== slideIndex) setSlideIndex(i);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, slides]);
  const addSlide = () => {
    const d = docRef.current;
    const page = d.pages[activeSlide] ?? d.pages[0]!;
    const { ops, pageId } = insertPageOps(d, page);
    if (structural(ops, { label: 'New slide' }).ok) {
      setSlideIndex(activeSlide + 1);
      setSel({ kind: 'node', id: pageId });
    }
  };
  const notesTimer = useRef(0);
  const [notesDraft, setNotesDraft] = useState<{ page: string; text: string } | null>(null);
  const flushNotes = (page: string, text: string) => {
    window.clearTimeout(notesTimer.current);
    if (notesTimer.current === 0) return;
    notesTimer.current = 0;
    track([{ op: 'notes', page, text }], { label: 'Speaker notes', group: `notes-${page}` });
    setNotesDraft(null);
  };
  const saveNotes = (page: string, text: string) => {
    window.clearTimeout(notesTimer.current);
    setNotesDraft({ page, text });
    notesTimer.current = window.setTimeout(() => flushNotes(page, text), 600);
  };

  /* ------------------------------------------------------------- ribbon api */

  const api: RibbonApi = {
    doc: viewDoc,
    slides,
    selected: selected ?? null,
    isPage: !!selectedId && isPage(selectedId),
    editing: sel.kind === 'text',
    hasTextSelection: sel.kind === 'text' && !!textSel,
    marks,
    textAttrs,
    history: { undo: () => state.undo(), redo: () => state.redo(), canUndo: state.canUndo, canRedo: state.canRedo, ...(state.undoLabel ? { undoLabel: state.undoLabel } : {}) },
    clipboard: {
      copy: () => {
        if (sel.kind === 'text') return void document.execCommand('copy');
        if (selectedId && !isPage(selectedId)) {
          clip.current = cloneSubtree(docRef.current, selectedId);
          setToast({ text: 'Copied. Paste puts it after the selected block.' });
        }
      },
      cut: () => {
        if (sel.kind === 'text') return void document.execCommand('cut');
        if (selectedId && !isPage(selectedId)) {
          clip.current = cloneSubtree(docRef.current, selectedId);
          remove(selectedId);
        }
      },
      paste: () => {
        if (sel.kind === 'text') {
          void navigator.clipboard?.readText().then((t) => t && editorRef.current?.chain().focus().insertContent(t).run(), () => setToast({ text: 'Use ⌘V to paste text.' }));
          return;
        }
        const nodes = clip.current;
        if (!nodes?.length) return;
        const d = docRef.current;
        const fresh = new Map(nodes.map((n) => [n.id, newNodeId(n.type[0]!)]));
        const copy = nodes.map((n) => ({ ...structuredClone(n), id: fresh.get(n.id)!, ...(n.type === 'frame' ? { children: n.children.map((c) => fresh.get(c)!) } : {}) })) as PageNode[];
        const anchorId = selectedId && !isPage(selectedId) ? selectedId : null;
        const parent = anchorId ? parentOf(d, anchorId)! : slides && slidePage ? slidePage : d.pages[0]!;
        const index = anchorId ? childrenOf(d, parent).indexOf(anchorId) + 1 : childrenOf(d, parent).length;
        if (structural([{ op: 'insert', parent, index, nodes: copy }], { label: 'Paste' }).ok) setSel({ kind: 'node', id: copy[0]!.id });
      },
      canPaste: sel.kind === 'text' || !!clip.current,
    },
    text: {
      toggle: (mark) => {
        const t = textTarget();
        if (!t) return;
        const ed = editorRef.current;
        if (t.editing && ed) {
          ed.chain().focus().toggleMark(mark).run();
          refreshMarks();
        } else formatWhole(t.id, { type: mark });
      },
      color: (token) => withSelection((ed) => ed.chain().focus().setMark('textStyle', { color: token }).run(), (id) => update(id, { text: { color: token } }, 'Text color')),
      highlight: (token) => withSelection(
        (ed) => (token ? ed.chain().focus().setMark('highlight', { color: token }).run() : ed.chain().focus().unsetMark('highlight').run()),
        (id) => formatWhole(id, { type: 'highlight', ...(token ? { attrs: { color: token } } : {}) }, !!token),
      ),
      font: (key) => withSelection((ed) => ed.chain().focus().setMark('textStyle', { font: key }).run(), (id) => update(id, { text: { font: key } }, 'Font')),
      size: (px) => {
        const t = textTarget();
        if (!t) return;
        const ed = editorRef.current;
        const base = textSize(t.id);
        const next = (current: number) => (px === 'up' ? current + (current >= 24 ? 2 : 1) : px === 'down' ? Math.max(6, current - (current >= 24 ? 2 : 1)) : px);
        if (t.editing && ed && !ed.state.selection.empty) ed.chain().focus().setMark('textStyle', { size: next(Number(ed.getAttributes('textStyle').size) || base) }).run();
        else update(t.id, { text: { size: next(base) } }, 'Text size', `size-${t.id}`);
      },
      align: (value) => {
        const t = textTarget();
        if (t) update(t.id, { text: { align: value === 'left' ? null : value } }, 'Align');
      },
      list: (kind) => {
        const t = textTarget();
        if (!t) return;
        const run = (ed: Editor) => (kind === 'bullet' ? ed.chain().focus().toggleBulletList().run() : ed.chain().focus().toggleOrderedList().run());
        if (t.editing && editorRef.current) run(editorRef.current);
        else {
          pendingAction.current = (ed) => {
            ed.commands.selectAll();
            run(ed);
          };
          startEditing(t.id, 'all');
        }
      },
      indent: (dir) => {
        const ed = editorRef.current;
        if (!ed) return;
        if (dir > 0) ed.chain().focus().sinkListItem('listItem').run();
        else ed.chain().focus().liftListItem('listItem').run();
      },
      lineHeight: (v) => {
        const t = textTarget();
        if (t) update(t.id, { text: { lineHeight: v } }, 'Line spacing');
      },
      link: () => {
        const ed = editorRef.current;
        if (!ed || ed.state.selection.empty) return;
        const href = window.prompt('Link address', ed.getAttributes('link').href ?? 'https://');
        if (href === null) return;
        if (!href || href === 'https://') ed.chain().focus().unsetLink().run();
        else if (/^(https?:|mailto:)/.test(href)) ed.chain().focus().setLink({ href }).run();
      },
      clear: () => withSelection((ed) => ed.chain().focus().unsetAllMarks().run(), (id) => {
        const node = docRef.current.nodes[id];
        if (node?.type !== 'text') return;
        const strip = (n: RichNode): RichNode => ({ ...n, ...(n.marks ? { marks: n.marks.filter((m) => m.type === 'link') } : {}), ...(n.content ? { content: n.content.map(strip) } : {}) });
        track([{ op: 'setText', id, content: strip(node.content) as RichText }, { op: 'update', id, set: { text: Object.fromEntries(Object.keys(node.text).map((k) => [k, null])) } }], { label: 'Clear formatting' });
      }),
      role: (role) => {
        const t = textTarget();
        if (t) update(t.id, { role }, 'Text style');
        else setToast({ text: 'Click a text box first, then pick a style.' });
      },
    },
    insert: (kind) => insert(kind),
    pickImage: (file) => {
      const reader = new FileReader();
      reader.onload = () => insert('image', { src: String(reader.result), alt: file.name.replace(/\.[^.]+$/, '') });
      reader.readAsDataURL(file);
    },
    design: {
      theme: (t) => track([{ op: 'theme', theme: swapTheme(docRef.current.theme, t) }], { label: 'Theme' }),
      page: (size) => structural([{ op: 'meta', size: size === 'slide' ? PAGE_SIZES['slide-16x9'] : PAGE_SIZES[size] }], { label: 'Page size' }),
      margins: (px) => structural(docRef.current.pages.map((p) => ({ op: 'update', id: p, set: { style: { padding: [Math.round(px * 0.6), px, px, px] } } }) as PageOp), { label: 'Margins' }),
    },
    block: {
      move: (delta) => {
        if (!selectedId) return;
        const ops = nudgeOps(docRef.current, selectedId, delta);
        if (ops) structural(ops, { label: 'Move' });
      },
      canMove: { up: !!selectedId && !!nudgeOps(viewDoc, selectedId, -1), down: !!selectedId && !!nudgeOps(viewDoc, selectedId, 1) },
      duplicate: () => {
        if (!selectedId) return;
        const { ops, newId } = duplicateOps(docRef.current, selectedId);
        if (structural(ops, { label: 'Duplicate' }).ok) setSel({ kind: 'node', id: newId });
      },
      remove: () => selectedId && remove(selectedId),
      lock: () => selected && update(selected.id, { locked: selected.locked ? null : true }, selected.locked ? 'Unlock' : 'Lock'),
      update: (set, label, group) => selectedId && update(selectedId, set, label, group),
    },
    refs: {
      cite: openCite,
      list: () => {
        flushText();
        const { ops, focus } = referenceListOps(docRef.current, newNodeId);
        if (!ops.length) return setToast({ text: 'The reference list is already up to date.' });
        if (structural(ops, { label: 'Reference list' }).ok) {
          setSel({ kind: 'node', id: focus });
          requestAnimationFrame(() => void elOf(focus)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
        }
      },
      style: (styleName: CiteStyle) => {
        flushText();
        const d = docRef.current;
        if ((d.citeStyle ?? 'apa') === styleName) return;
        const ops = citeStyleOps(d, styleName);
        const list = referenceListNode(d) ? referenceListOps({ ...d, citeStyle: styleName, nodes: d.nodes }, newNodeId).ops : [];
        track([...ops, ...list], { label: 'Citation style' });
      },
      check: () => setPanel('review'),
      library: openCite,
    },
    fellow: {
      open: () => (sel.kind === 'text' && editorRef.current && !editorRef.current.state.selection.empty ? void onPill('edit') : host.agent?.open ? void host.agent.open().catch(e=>setToast({text:e instanceof Error ? e.message : 'Could not open DaFellow.'})) : fellowNeedsText()),
      checkBrief: () => {
        setPanel('brief');
        void runReviewer();
      },
      findEvidence: () => (sel.kind === 'text' && editorRef.current && !editorRef.current.state.selection.empty ? void onPill('evidence') : fellowNeedsText()),
      cite: openCite,
      design: () => void runDesign(),
      notes: () => setToast({ text: 'Writing speaker notes runs on DaFellow’s model, which isn’t connected here. Your notes are under the slide.' }),
      rehearse: () => setPresenting({ start: activeSlide, rehearse: true }),
      addToChat: () => void onPill('chat'),
      canChat: !!host.agent?.prepare,
    },
    slide: {
      add: addSlide,
      duplicate: () => {
        const page = docRef.current.pages[activeSlide];
        if (!page) return;
        const { ops } = duplicateOps(docRef.current, page);
        if (structural(ops, { label: 'Duplicate slide' }).ok) setSlideIndex(activeSlide + 1);
      },
      remove: () => {
        const page = docRef.current.pages[activeSlide];
        if (!page || docRef.current.pages.length < 2) return;
        if (structural([{ op: 'remove', id: page }], { label: 'Delete slide' }).ok) {
          setSlideIndex(Math.max(0, activeSlide - 1));
          setSel({ kind: 'none' });
          setToast({ text: 'Slide deleted.', undo: true });
        }
      },
      present: () => setPresenting({ start: activeSlide, rehearse: false }),
      notesOpen,
      toggleNotes: () => setNotesOpen((o) => !o),
    },
    view: {
      zoom,
      setZoom: (z) => {
        autoZoom.current = false;
        setZoom(Math.max(0.3, Math.min(2, Math.round(z * 10) / 10)));
      },
      fit: () => {
        autoZoom.current = true;
        fitZoom();
      },
      panel,
      setPanel,
      focus: focusMode,
      setFocus: setFocusMode,
      print: host.exportPdf
        ? () => {
            flushText();
            host.exportPdf?.(docRef.current);
          }
        : undefined,
    },
    checks: problemCount + citationIssues.length,
    suggestions: pending.length,
  };
  fellowEditRef.current = api.fellow.open;

  function fitZoom() {
    const el = scrollRef.current;
    if (!el) return;
    const w = (el.clientWidth - (slides ? 120 : 96)) / doc.size.width;
    // Leave room for the notes and, when DaFellow floats, for its composer.
    const h = slides ? (el.clientHeight - (notesOpen ? 110 : 30) - ((agent && !agent.docked) || reviewingRef.current ? 150 : 70)) / doc.size.height : Infinity;
    setZoom(Math.max(0.3, Math.min(slides ? 1.6 : 1, Math.round(Math.min(w, h) * 20) / 20)));
  }
  const fitRef = useRef(fitZoom);
  fitRef.current = fitZoom;
  // While DaFellow's change waits, the slide and its note fit above the composer's line at the foot (G6).
  const reviewingRef = useRef(false);
  reviewingRef.current = !!proposal;
  useLayoutEffect(() => {
    if (autoZoom.current) fitZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slides, notesOpen, !!proposal]);

  // The contextual tab follows the selection.
  const showBlock = !!selected && sel.kind === 'node' && selected.type !== 'text';
  useEffect(() => {
    if (showBlock) setRibbonTab('block');
    else setRibbonTab((t) => (t === 'block' ? 'home' : t));
  }, [showBlock, selectedId]);

  /* --------------------------------------------------------------- render */

  void tick;
  const selBox = selectedId ? boxOf(selectedId) : null;
  const hoverBox = hover && hover !== selectedId && !proposal && !drag.current?.active ? boxOf(hover) : null;
  const parentId = selectedId ? parentOf(viewDoc, selectedId) : undefined;
  const parentBox = parentId && parentId !== PAGES ? boxOf(parentId) : null;
  // Floating text UI is computed from the live editor every render, so it stays with the words while scrolling.
  const liveSel = sel.kind === 'text' && textSel && !assist && !asking && !citing && editorRef.current ? rangeBox(editorRef.current.state.selection.from, editorRef.current.state.selection.to) : null;
  const assistBox = assist ? ((assist.range && rangeBox(assist.range.from, assist.range.to)) ?? assist.box) : null;
  const canvasWidth = canvasRef.current?.clientWidth ?? 1200;
  const clampX = (center: number, width: number) => Math.max(width / 2 + 12, Math.min(canvasWidth - width / 2 - 12, center));
  // G2 · the companion hops to the left end of the selection bar while it's up (silent), and goes home after.
  useLayoutEffect(() => {
    const present = host.agent?.companion;
    if (!present || companionMode.current === 'ask') return;
    if (liveSel) {
      const r = canvasRef.current?.ownerDocument.querySelector('.dfs-pill')?.getBoundingClientRect();
      if (!r) return;
      companionMode.current = 'toolbar';
      void present({ mode: 'toolbar', anchor: { x: r.left, y: r.top, width: r.width, height: r.height } }).catch(() => undefined);
    } else if (companionMode.current === 'toolbar') {
      companionMode.current = null;
      void present(null).catch(() => undefined);
    }
  }, [!!liveSel, liveSel?.left, liveSel?.top, liveSel?.width, host.agent]);
  // Margin pins for the reviewer's comments, beside the page like a marker's numbers.
  const pins: Array<{ c: ReviewComment; left: number; top: number }> = [];
  for (const c of comments) {
    const el = c.nodeId ? elOf(c.nodeId) : null;
    const page = el?.closest('.dfp-page');
    if (!el || !page) continue;
    const pb = toCanvas(page.getBoundingClientRect()), box = toCanvas(el.getBoundingClientRect());
    const prev = pins.at(-1);
    const top = prev && prev.left === pb.left + pb.width + 10 && box.top < prev.top + 30 ? prev.top + 30 : box.top;
    pins.push({ c, left: pb.left + pb.width + 10, top });
  }
  // G1 · G2 · G6 · the change in focus: its slide is shown, it scrolls into view, and its ✓ ✕ sit beside it.
  const focusChange = proposal && review?.focus ? proposal.review.changes.find((c) => c.id === review.focus) : undefined;
  const [pillAt, setPillAt] = useState<{ left: number; top: number } | null>(null);
  const shownFocus = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (!focusChange) { setPillAt(null); shownFocus.current = null; return; }
    if (slides && focusChange.page) {
      const i = viewDoc.pages.indexOf(focusChange.page);
      if (i >= 0 && i !== activeSlide) { setSlideIndex(i); return; }
    }
    const frame = requestAnimationFrame(() => {
      const canvas = canvasRef.current, scroller = scrollRef.current;
      if (!canvas || !scroller) return;
      const el = focusChange.kind === 'notes' ? canvas.querySelector('.dfs-notes') : elOf(focusChange.nodeId);
      // The change in focus may be struck words and new ones over several lines: its box is all of them.
      const runs = focusChange.kind === 'text' && el ? [...el.querySelectorAll(`mark[style*="${REVIEW_WASH_FOCUS.slice(1)}"], [style*="8a908c"]`)] : [];
      const run = runs[0] ?? null;
      const target = run ?? el;
      if (!target) { setPillAt(null); return; }
      const rects = runs.length ? runs.flatMap((x) => [...x.getClientRects()]) : [target.getBoundingClientRect()];
      const r = { top: Math.min(...rects.map((x) => x.top)), bottom: Math.max(...rects.map((x) => x.bottom)), right: Math.max(...rects.map((x) => x.right)), height: rects[0]!.height };
      const c = canvas.getBoundingClientRect(), view = scroller.getBoundingClientRect();
      const page = (target.closest('.dfp-page') ?? target).getBoundingClientRect();
      const line = Math.min(r.height, run ? 30 : 40);
      // Docs: in the page's right margin. Slides: just after the change, or beside the slide when it would cover words.
      const right = focusChange.kind === 'notes' ? r.right + 12 : slides ? (r.right + 112 <= page.right ? r.right + 16 : page.right + 16) : page.right + 20;
      // A page with no margin left beside it (DaFellow docked, a narrow window): the ✓ ✕ never cover the words; the
      // composer's list and ⌘↵ / ⌘⌫ decide the change instead.
      if (focusChange.kind !== 'notes' && right - c.left + 100 > canvas.clientWidth) { setPillAt(null); return; }
      setPillAt({ left: Math.max(8, Math.min(right - c.left, canvas.clientWidth - 104)), top: r.top - c.top + line / 2 });
      if (shownFocus.current !== focusChange.id) {
        shownFocus.current = focusChange.id;
        // A slide fits the view already; a document scrolls the change into view above the composer.
        if (!slides && (r.top < view.top + 60 || r.bottom > view.bottom - 170)) scroller.scrollBy({ top: r.top - (view.top + view.height * 0.38), behavior: 'smooth' });
      }
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusChange?.id, reviewed, zoom, activeSlide, panelOpen, slides]);
  const changedSlides = useMemo(() => (slides && proposal && review ? new Set(proposal.review.changes.filter((c) => c.page && review.decisions[c.id] === 'pending').map((c) => c.page!)) : undefined), [slides, proposal, review]);
  const notesChange = proposal && review && slidePage ? proposal.review.changes.find((c) => c.kind === 'notes' && c.page === slidePage && review.decisions[c.id] === 'pending') : undefined;
  const overflowFlags = layoutDiag.filter((d) => d.code === 'slide-overflow' || d.code === 'clipped').map((d) => ({ d, box: d.nodeId ? boxOf(d.nodeId) : null })).filter((f) => f.box);
  const themeStyle = useMemo(() => `${BASE_CSS}\n${themeCss(viewDoc.theme, '.dfs-doc')}`, [viewDoc.theme]);
  const colors = viewDoc.theme.colors;
  const words = useMemo(() => Object.values(doc.nodes).reduce((n, node) => n + (node.type === 'text' ? wordCount(node.content) : 0), 0), [doc.nodes]);
  const pageInView = (() => {
    if (slides) return activeSlide + 1;
    const scroller = scrollRef.current;
    if (!scroller) return 1;
    const mid = scroller.getBoundingClientRect().top + scroller.clientHeight / 2;
    const slots = scroller.querySelectorAll<HTMLElement>('[data-page-slot]');
    for (let i = 0; i < slots.length; i++) if (slots[i]!.getBoundingClientRect().bottom >= mid) return i + 1;
    return Math.max(1, slots.length);
  })();
  const shownPages = slides ? (slidePage ? [slidePage] : []) : viewDoc.pages;
  const share: ShareItem[] = [
    { id: 'invite', label: 'Invite people', icon: <UserPlus size={16} />, run: () => (host.share?.invite ? host.share.invite() : setToast({ text: 'Sharing is handled by DaFellow; it isn’t connected here.' })), disabled: !host.share?.invite, ...(host.share?.invite ? {} : { hint: 'Platform' }) },
    { id: 'link', label: 'Copy link', icon: <Link size={16} />, run: () => host.share?.copyLink?.(), disabled: !host.share?.copyLink },
    { id: 'pdf', label: 'Download PDF', icon: <FilePdf size={16} />, run: () => api.view.print?.(), divider: true, disabled: !api.view.print },
    { id: 'html', label: 'Download web page', icon: <FileHtml size={16} />, run: () => (host.exportHtml ? (flushText(), host.exportHtml(docRef.current)) : setToast({ text: 'Not available here.' })), disabled: !host.exportHtml },
    { id: 'docx', label: slides ? 'PowerPoint (.pptx)' : 'Word (.docx)', icon: <FileDoc size={16} />, run: () => {}, disabled: true, hint: 'Next' },
    { id: 'access', label: 'Manage access', icon: <ShieldCheck size={16} />, run: () => host.share?.manage?.(), disabled: !host.share?.manage, divider: true },
  ];

  const briefView = brief === undefined ? undefined : brief ? {
    title: brief.title,
    course: brief.course,
    meta: [brief.due && `Due ${brief.due}`, brief.weight, 'synced from your course'].filter(Boolean).join(' · '),
    summary: brief.summary,
    requirements: brief.requirements.map((r) => {
      const c = coverage.find((x) => x.id === r.id);
      const node = c?.evidence?.nodeId;
      return {
        id: r.id, text: r.text, status: c?.status ?? 'unknown', note: c?.note,
        ...(node ? { onFocus: () => { if (sel.kind === 'text') endEditing({ kind: 'node', id: node }); else setSel({ kind: 'node', id: node }); if (slides) { const pg = ancestors(docRef.current, node).at(-1); const i = pg ? docRef.current.pages.indexOf(pg) : -1; if (i >= 0) setSlideIndex(i); } requestAnimationFrame(() => void elOf(node)?.scrollIntoView({ behavior: 'smooth', block: 'center' })); } } : {}),
      };
    }),
    sources: brief.sources.map((s) => ({ id: s.id, title: s.title, kind: s.kind, ...(s.reference && !slides ? { onCite: () => insertCitation(s.reference!, '') } : {}) })),
  } : null;

  const deciding = proposal ? {
    title: proposal.title,
    detail: proposal.explanation ?? (proposal.before !== undefined ? 'Struck-through words go, highlighted words come in.' : 'Previewed in place.'),
    hostId: proposal.hostId,
    onAccept: () => decide(true),
    onReject: () => decide(false),
    onRetry: proposal.retry,
  } : undefined;
  const panelTabs = [
    { id: 'brief', label: 'Brief', icon: <ListChecks size={18} />, badge: coverage.filter((c) => c.status === 'missing' || c.status === 'partial').length || undefined, content: <BriefPanel brief={briefView} checked={!!brief} /> },
    {
      id: 'review', label: 'Review', icon: <FellowMarkSmall />, badge: pending.length + checks.filter((c) => c.severity === 'error').length + citationIssues.length || undefined,
      content: (
        <ReviewPanel
          suggestions={pending.map((p) => ({ id: p.id, title: p.tx.label ?? 'Suggested change', detail: p.explanation }))}
          onReview={reviewSuggestion}
          deciding={deciding}
          reviewer={{ running: reviewer.running, message: reviewer.message, on: reviewer.on, run: brief ? () => void runReviewer() : null, linked: !!brief }}
          comments={comments}
          activeComment={activeComment}
          onComment={showComment}
          nodeName={(id) => nodeLabel(doc.nodes[id])}
          checks={checks}
          citationIssues={citationIssues}
          onPick={(id) => { setSel({ kind: 'node', id }); requestAnimationFrame(() => void elOf(id)?.scrollIntoView({ behavior: 'smooth', block: 'center' })); }}
          onFix={(d) => {
            if (d.code !== 'page-overflow' || !d.nodeId) return;
            const page = ancestors(docRef.current, d.nodeId).at(-1);
            if (!continueOnNextPage(page)) setToast({ text: 'Nothing on this page can move without leaving it empty.' });
          }}
        />
      ),
    },
    {
      id: 'outline', label: slides ? 'Layers' : 'Outline', icon: <Rows size={18} />,
      content: <OutlinePanel doc={viewDoc} selectedId={selectedId} label={nodeLabel} onSelect={(id) => {
        if (sel.kind === 'text') endEditing({ kind: 'node', id });
        else setSel({ kind: 'node', id });
        requestAnimationFrame(() => void elOf(id)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
      }} />,
    },
  ].map((t) => ({ ...t, badge: t.badge ?? 0 }));

  return (
    <div className="dfs" data-testid="page-editor">
      <style>{themeStyle}</style>
      <EditorShell
        onHome={onHome}
        app={slides ? 'slides' : 'docs'}
        title={doc.title}
        onTitle={(t) => track([{ op: 'meta', title: t }], { label: 'Rename' })}
        preferences={host.preferences}
        save={notesDraft && state.save.state === 'saved' ? 'saving' : state.save.state}
        saveDetail={notesDraft && state.save.state === 'saved' ? 'Saving speaker notes' : state.save.detail}
        saveActions={{ retry: state.retrySave, reload: state.reload ? () => void state.reload!().then(() => setToast({ text: 'Showing the saved version. Unsaved changes were discarded.' })) : undefined }}
        tabs={tabsFor(api)}
        tab={ribbonTab}
        onTab={setRibbonTab}
        ribbon={ribbonFor(api, ribbonTab)}
        compact={<CompactBar api={api} />}
        commands={commandsFor(api)}
        onAsk={host.agent?.prepare ? async (text) => {
          const a = sel.kind === 'text' ? textAnchor() : null;
          if (!a) return { status: 'refused', message: 'Select the words DaFellow should work on, then try again.' };
          const outcome = await prepareFor(a, text);
          if (outcome.status === 'delivered') setToast({ text: outcome.message });
          return outcome;
        } : undefined}
        notice={notice ? { ...notice, onDismiss: () => setNotice(null) } : null}
        share={share}
        handIn={host.handIn ? () => { flushText(); host.handIn!(docRef.current); } : undefined}
        action={slides ? <button type="button" className="ek-pill is-tonal" onClick={api.slide.present}><Play size={15} weight="fill" /> Present</button> : undefined}
        panel={focusMode || (!host.brief && !host.agent && !host.proposals && !agent) ? undefined : { tabs: panelTabs, active: panelTab, onActive: (id) => setPanelTab(id as PanelId), open: panelOpen, onOpen: setPanelOpen }}
        aside={slides && !focusMode ? (
          <SlideStrip store={store} doc={viewDoc} active={activeSlide} {...(changedSlides ? { changed: changedSlides } : {})} onPick={(i) => { if (sel.kind === 'text') endEditing({ kind: 'none' }); else setSel({ kind: 'none' }); setSlideIndex(i); }} onAdd={addSlide} onMove={(from, to) => {
            const id = docRef.current.pages[from];
            if (id && structural([{ op: 'move', id, parent: PAGES, index: to }], { label: 'Move slide' }).ok) setSlideIndex(to);
          }} />
        ) : undefined}
        status={(
          <>
            <StatusPill>
              <span>{slides ? 'Slide' : 'Page'} {Math.min(pageInView, doc.pages.length)} of {doc.pages.length}</span>
              <i />
              <span>{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
            </StatusPill>
            <ZoomPill zoom={zoom} onZoom={api.view.setZoom} onFit={api.view.fit} />
          </>
        )}
        agent={agent}
        focus={focusMode}
      >
        {focusMode && <button type="button" className="dfs-exit-focus" onClick={() => setFocusMode(false)}>Exit focus</button>}
        {proposal && review && !hostHolds && <ReviewBar state={review} onAction={reviewAct} />}
        {decided && !hostHolds && (() => {
          const o = reviewOutcome(decided.state);
          return (
            <div className="dfs-toast is-decided" role="status">
              <strong>{o.title}</strong>{o.text && <span>{o.text}</span>}
              {!!decided.revert?.length && <button type="button" onClick={revertDecided}>Undo</button>}
              <button type="button" aria-label="Dismiss" onClick={() => setDecided(null)} style={{ color: 'inherit' }}><X size={13} /></button>
            </div>
          );
        })()}
        <div className={`dfs-scroll${slides ? ' is-slides' : ''}${proposal && !slides ? ' is-reviewing' : ''}`} ref={scrollRef} onScroll={() => setTick((t) => t + 1)}>
          <div className="dfs-canvas" ref={canvasRef} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerLeave={() => setHover(null)}>
            <div className="dfs-doc dfp-doc" ref={pagesRef} style={{ zoom, display: 'flex', flexDirection: 'column', gap: 40 / zoom }}>
              {shownPages.map((page) => (
                <PageSlot key={page} store={store} id={page} index={viewDoc.pages.indexOf(page)} root={scrollRef.current} renderEditor={renderEditor} label={slides ? '' : (kindLabel ?? 'Designed document')} />
              ))}
            </div>
            {slides && notesOpen && slidePage && notesChange && (
              <div className="dfs-notes is-review" style={{ width: doc.size.width * zoom }} aria-label="Speaker notes, changed by DaFellow">
                {notesChange.before && <s>{proposal!.review.original.notes?.[slidePage]}</s>}
                {notesChange.after && <mark>{proposal!.review.preview.notes?.[slidePage]}</mark>}
              </div>
            )}
            {slides && notesOpen && slidePage && !notesChange && (
              <div className="dfs-notes" style={{ width: doc.size.width * zoom }}>
                <textarea
                  aria-label="Speaker notes"
                  placeholder="Speaker notes — what you will say on this slide"
                  value={notesDraft?.page === slidePage ? notesDraft.text : (doc.notes?.[slidePage] ?? '')}
                  onChange={(e) => saveNotes(slidePage, e.target.value)}
                  onBlur={() => { if (notesDraft) flushNotes(notesDraft.page, notesDraft.text); }}
                  onPointerDown={(e) => e.stopPropagation()}
                />
              </div>
            )}
            <div className="dfs-overlay" aria-hidden="true">
              {parentBox && sel.kind === 'node' && <div className="dfs-box is-parent" style={parentBox} />}
              {hoverBox && <div className="dfs-box is-hover" style={hoverBox} />}
              {selBox && sel.kind === 'node' && !proposal && (
                <div className={`dfs-box is-selected${selected?.locked ? ' is-locked' : ''}`} style={selBox}>
                  {!selected?.locked && !isPage(selectedId!) && (
                    <>
                      <span className="dfs-handle" data-h="e" style={{ left: selBox.width, top: selBox.height / 2 }} onPointerDown={(e) => beginResize(e, selectedId!, 'e')} />
                      {selected?.type !== 'text' && <span className="dfs-handle" data-h="s" style={{ left: selBox.width / 2, top: selBox.height }} onPointerDown={(e) => beginResize(e, selectedId!, 's')} />}
                      {selected?.type !== 'text' && <span className="dfs-handle" data-h="se" style={{ left: selBox.width, top: selBox.height }} onPointerDown={(e) => beginResize(e, selectedId!, 'se')} />}
                      <span className="dfs-grip" title="Drag to move (⌥↑ ⌥↓)" style={{ left: 0, top: 0 }} onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); beginDrag(e, selectedId!); }}>
                        <DotsSixVertical size={14} weight="bold" />
                      </span>
                    </>
                  )}
                </div>
              )}
              {sel.kind === 'text' && selBox && <div className="dfs-box is-editing" style={selBox} />}
              {dropHint && <div className="dfs-drop-target" style={dropHint.container} />}
              {dropHint && <div className={`dfs-drop ${dropHint.horizontal ? 'is-v' : 'is-h'}`} style={dropHint.line} />}
              {guides.map((g, i) => <div key={i} className="dfs-guide" style={{ left: g.left, top: g.top, width: Math.max(1, g.width), height: Math.max(1, g.height) }} />)}
              {sizeBadge && <div className="dfs-size" style={{ left: sizeBadge.left, top: sizeBadge.top }}>{sizeBadge.text}</div>}
            </div>
            {pins.map(({ c, left, top }) => (
              <button key={c.n} type="button" className={`dfs-pin${activeComment === c.n ? ' is-active' : ''}${c.kind === 'model' ? ' is-model' : ''}`} style={{ left, top }} title={`${c.kind === 'brief' ? `Brief point ${c.requirement}` : c.kind === 'citations' ? 'Citations' : 'DaFellow'}: ${c.text}`} aria-label={`Comment ${c.n}`} onClick={() => showComment(c)}>
                {c.n}
              </button>
            ))}
            {pillAt && focusChange && (
              <ReviewPill at={pillAt} label={focusChange.where ?? focusChange.after} onKeep={() => reviewAct({ type: 'keep', id: focusChange.id })} onUndo={() => reviewAct({ type: 'undo', id: focusChange.id })} />
            )}
            {overflowFlags.map(({ d, box }) => (
              <button key={`${d.code}-${d.nodeId}`} type="button" className="dfs-overflow-flag" style={{ left: box!.left + box!.width / 2, top: box!.top + box!.height }} onClick={() => d.nodeId && setSel({ kind: 'node', id: d.nodeId })}>
                {d.message}
              </button>
            ))}
            {liveSel && (
              <TextPill
                at={{ left: clampX(liveSel.left + liveSel.width / 2, 700), top: liveSel.top }}
                marks={marks}
                onCommand={(c) => void onPill(c)}
                onMark={(m) => api.text.toggle(m)}
                colorMenu={<PillColor colors={colors} onPick={(token) => api.text.color(token)} />}
                onCite={slides ? undefined : openCite}
                canChat={!!host.agent?.prepare}
                available={{ edit: !!(host.agent?.instruct || host.agent?.quick || host.agent?.prepare), rewrite: !!(host.agent?.quick || host.agent?.prepare), evidence: !!(host.agent?.findEvidence || host.agent?.prepare), explain: !!(host.agent?.explain || host.agent?.prepare) }}
              />
            )}
            {assist && assistBox && (
              <AssistBox
                at={{ left: clampX(assistBox.left + assistBox.width / 2, 440), top: assistBox.top + assistBox.height + 10 }}
                quote={assist.quote}
                note={assist.note}
                working={assist.working}
                onClose={closeAssist}
                onChoice={onAssistChoice}
                onInstruction={(text) => void onInstruction(text)}
                extra={assist.evidence?.length ? (
                  <div className="ps-evidence">
                    {assist.evidence.map((e, i) => (
                      <div key={i} className="ps-evidence-item">
                        <p className="ps-evidence-quote">“{e.quote}”</p>
                        <div className="ps-row">
                          <span className="ek-muted-sm">{e.title}{e.locator ? ` · ${e.locator}` : ''}</span>
                          <button type="button" className="ek-pill is-primary is-small" style={{ marginLeft: 'auto' }} onClick={() => {
                            const src = sources.find((s) => s.id === e.sourceId);
                            const ref: Reference = src?.reference ?? { id: e.sourceId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'src', type: 'document', title: e.title, courseSource: { id: e.sourceId, version: '' } };
                            pin(false);
                            setAssist(null);
                            insertCitation(ref, e.locator, e.quote);
                          }}>Cite</button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : undefined}
              />
            )}
            {citing && (
              <CitePicker
                at={{ left: Math.min(citing.left, canvasWidth - 400), top: citing.top }}
                style={doc.citeStyle ?? 'apa'}
                refs={Object.values(doc.refs ?? {})}
                sources={sources}
                onInsert={(ref, locator) => insertCitation(ref, locator)}
                onClose={() => setCiting(null)}
              />
            )}
          </div>
        </div>
      </EditorShell>
      {presenting && (
        <Presenter store={store} doc={doc} start={presenting.start} rehearse={presenting.rehearse} onClose={(timings) => {
          setPresenting(null);
          if (timings) {
            const total = timings.reduce((a, b) => a + b, 0);
            const longest = timings.indexOf(Math.max(...timings));
            const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}`;
            setToast({ text: `Rehearsal: ${mmss(total)} total · longest on slide ${longest + 1} (${mmss(timings[longest] ?? 0)})` });
          }
        }} />
      )}
      {toast && (
        <div className="dfs-toast" role="status">
          {toast.text}
          {toast.undo && <button type="button" onClick={() => { state.undo(); setToast(null); }}>Undo</button>}
          <button type="button" aria-label="Dismiss" onClick={() => setToast(null)} style={{ color: 'inherit' }}><X size={13} /></button>
        </div>
      )}
    </div>
  );
}

function FellowMarkSmall() {
  return <FellowGlyph size={18} />;
}

function PillColor({ colors, onPick }: { colors: Record<string, string>; onPick: (token: string | null) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}>
      <button type="button" className="is-icon" aria-label="Text color" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen((o) => !o)}>
        <span style={{ fontWeight: 700, fontSize: 14, borderBottom: '3px solid currentColor', lineHeight: 1 }}>A</span>
      </button>
      <Menu open={open} onClose={() => setOpen(false)} style={{ top: 'calc(100% + 10px)', left: -80, minWidth: 0 }}>
        <SwatchGrid colors={colors} allowNone onPick={(t) => { setOpen(false); onPick(t); }} />
      </Menu>
    </span>
  );
}
