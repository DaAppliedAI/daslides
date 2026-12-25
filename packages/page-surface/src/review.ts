// Board 28 G1–G7 · DaFellow's proposal, reviewed change by change. A change is one run of rewritten words inside a
// text box (struck old words beside the new ones), or a whole box, slide part, speaker note or setting. Keeping some
// and undoing others is exact: undoing writes your words back over DaFellow's (or puts the box back as it was), so
// accepting the proposal and then committing the undo leaves the page as the student decided.
import type { ReviewDecision, ReviewItem } from '@da-editor/kit';
import { diffPreview, flatten, insertInline, parseRichText, replaceRange, toggleMarkRange, wordDiff, type RichMark, type RichText } from '@da-editor/rich-text';
import { PAGES, ancestors, applyTransaction, transaction, type PageDoc, type PageNode, type PageOp, type PageTransaction } from '@da-editor/page-engine';

const LEAF = '￼';
type TextNode = Extract<PageNode, { type: 'text' }>;
export type Hunk = { aStart: number; aEnd: number; bStart: number; bEnd: number; removed: string; added: string };
export type PageChange = ReviewItem & {
  /** text: one run of words in `nodeId`; node: a whole box; notes: a slide's speaker notes; doc: title, theme, sources. */
  kind: 'text' | 'node' | 'notes' | 'doc';
  nodeId: string;
  /** The page (or slide) it is on, for ‹ › across slides and the rail's pencil. */
  page?: string;
  hunk?: Hunk;
};
export type PageReview = {
  tx: PageTransaction;
  original: PageDoc;
  preview: PageDoc;
  /** The proposal's own inverse on the original: undoing a whole box uses its part of it. */
  inverse: PageOp[];
  changes: PageChange[];
};

/* ----------------------------------------------------------------- hunks */

/** A run of unchanged words this short between two changes reads as one rewrite ("so a reader … is big or small"). */
const smallBridge = (text: string) => !text.includes('\n') && text.length <= 14 && text.trim().split(/\s+/).filter(Boolean).length <= 2;

export function textHunks(a: string, b: string): Hunk[] {
  type Run = { same: true; text: string } | ({ same: false } & Hunk);
  const runs: Run[] = [];
  let ai = 0, bi = 0;
  for (const part of wordDiff(a, b)) {
    const last = runs.at(-1);
    if (part.type === 'same') { runs.push({ same: true, text: part.text }); ai += part.text.length; bi += part.text.length; continue; }
    const hunk: Run = last && !last.same ? last : (runs.push({ same: false, aStart: ai, aEnd: ai, bStart: bi, bEnd: bi, removed: '', added: '' }), runs.at(-1)!);
    if (hunk.same) continue;
    if (part.type === 'del') { hunk.removed += part.text; hunk.aEnd += part.text.length; ai += part.text.length; }
    else { hunk.added += part.text; hunk.bEnd += part.text.length; bi += part.text.length; }
  }
  // Fold short unchanged bridges into the rewrite around them.
  for (let i = 1; i < runs.length - 1; i++) {
    const before = runs[i - 1]!, bridge = runs[i]!, after = runs[i + 1]!;
    if (!bridge.same || before.same || after.same || !smallBridge(bridge.text)) continue;
    runs.splice(i - 1, 3, { same: false, aStart: before.aStart, aEnd: after.aEnd, bStart: before.bStart, bEnd: after.bEnd, removed: before.removed + bridge.text + after.removed, added: before.added + bridge.text + after.added });
    i--;
  }
  return runs.filter((r): r is { same: false } & Hunk => !r.same).map(tighten).filter((h) => h.removed !== '' || h.added !== '');
}

/**
 * Words carry their punctuation ("reader," / "reader."), so a run can start or end with letters both sides share.
 * Trim what both sides share at either end, but only back to a word's edge: ", even if they skim it" is the change,
 * not "reader, even if they skim it."; "cat" → "car" stays a whole word.
 */
const wordy = (ch: string | undefined) => !!ch && /[\p{L}\p{N}’']/u.test(ch);
function tighten(h: Hunk): Hunk {
  const a = h.removed, b = h.added;
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  while (p > 0 && (wordy(a[p]) || wordy(b[p])) && wordy(a[p - 1])) p--;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  while (q > 0 && (wordy(a[a.length - 1 - q]) || wordy(b[b.length - 1 - q])) && wordy(a[a.length - q])) q--;
  if (!p && !q) return h;
  return { aStart: h.aStart + p, aEnd: h.aEnd - q, bStart: h.bStart + p, bEnd: h.bEnd - q, removed: a.slice(p, a.length - q), added: b.slice(p, b.length - q) };
}

const flat = (content: unknown) => flatten(parseRichText(content)).text;
const words = (text: string) => text.replaceAll(LEAF, '').replace(/\s+/g, ' ').trim();

/* --------------------------------------------------------------- changes */

/** Ids the proposal's operations touch, in order, with what kind of thing each is. */
function touched(tx: PageTransaction) {
  const nodes: string[] = [], notes: string[] = [];
  let doc = false;
  const add = (list: string[], id: string) => { if (!list.includes(id)) list.push(id); };
  for (const op of tx.ops) {
    if (op.op === 'insert') add(nodes, op.nodes[0]!.id);
    else if (op.op === 'notes') add(notes, op.page);
    else if (op.op === 'meta' || op.op === 'theme' || op.op === 'refs') doc = true;
    else add(nodes, op.id);
  }
  return { nodes, notes, doc };
}

/** A slide part in the board's words: a display or title box is the slide's Title. */
const partName = (label: (node: PageNode | undefined) => string) => (node: PageNode | undefined) => (node?.type === 'text' && !node.name && (node.role === 'display' || node.role === 'title') ? 'Title' : label(node));

export function pageReview(original: PageDoc, tx: PageTransaction, nodeLabel: (node: PageNode | undefined) => string): PageReview | null {
  const label = partName(nodeLabel);
  const applied = applyTransaction(original, tx);
  if (!applied.ok) return null;
  const preview = applied.doc, slides = original.mode === 'slides';
  const pageOf = (doc: PageDoc, id: string) => (doc.pages.includes(id) ? id : ancestors(doc, id).at(-1));
  const where = (doc: PageDoc, id: string, part: string) => {
    if (!slides) return undefined;
    const page = pageOf(doc, id);
    const n = page ? doc.pages.indexOf(page) : -1;
    return n >= 0 ? `Slide ${n + 1} · ${part}` : part;
  };
  const changes: PageChange[] = [];
  const { nodes, notes, doc } = touched(tx);
  // Inserted boxes nested in another inserted box belong to that box's change.
  const inserted = new Set(nodes.filter((id) => !original.nodes[id] && preview.nodes[id]));
  for (const id of nodes) {
    const was = original.nodes[id], now = preview.nodes[id];
    if (!was && now && ancestors(preview, id).some((a) => inserted.has(a))) continue;
    const page = pageOf(now ? preview : original, id);
    if (was?.type === 'text' && now?.type === 'text') {
      const a = flat(was.content), b = flat(now.content);
      if (a !== b) {
        const hunks = textHunks(a, b);
        // Citations and fields can't be rewritten word by word: the box is one change, put back whole.
        if (hunks.some((h) => (h.removed + h.added).includes(LEAF)) || !hunks.length) {
          changes.push({ id: '', kind: 'node', nodeId: id, ...(page ? { page } : {}), ...(where(preview, id, label(now)) ? { where: where(preview, id, label(now))! } : {}), before: words(a), after: words(b) });
        } else {
          for (const hunk of hunks) changes.push({ id: '', kind: 'text', nodeId: id, ...(page ? { page } : {}), ...(where(preview, id, label(now)) ? { where: where(preview, id, label(now))! } : {}), hunk, before: words(hunk.removed), after: words(hunk.added) });
        }
        continue;
      }
    }
    const node = now ?? was;
    const name = label(node);
    const text = (n: PageNode | undefined) => (n?.type === 'text' ? words(flat(n.content)) : '');
    changes.push({
      id: '', kind: 'node', nodeId: id, ...(page ? { page } : {}),
      ...(where(now ? preview : original, id, name) ? { where: where(now ? preview : original, id, name)! } : {}),
      before: was ? text(was) || (now ? `${name} as it was` : name) : '',
      after: now ? text(now) || (was ? `${name} changed` : `${name} added`) : '',
    });
  }
  for (const page of notes) {
    const a = original.notes?.[page] ?? '', b = preview.notes?.[page] ?? '';
    if (a === b) continue;
    changes.push({ id: '', kind: 'notes', nodeId: page, page, ...(where(preview, page, 'Speaker notes') ? { where: where(preview, page, 'Speaker notes')! } : {}), before: words(a), after: words(b) });
  }
  if (doc && (original.title !== preview.title || JSON.stringify(original.theme) !== JSON.stringify(preview.theme) || JSON.stringify(original.refs ?? {}) !== JSON.stringify(preview.refs ?? {}) || original.citeStyle !== preview.citeStyle)) {
    const titled = original.title !== preview.title;
    changes.push({ id: '', kind: 'doc', nodeId: PAGES, where: titled ? 'Title' : 'Look and sources', before: titled ? original.title : '', after: titled ? preview.title : 'Theme or sources changed' });
  }
  // Reading order: by page, then where the box sits, then along the words.
  const order = (c: PageChange) => {
    const page = c.page ? preview.pages.indexOf(c.page) : preview.pages.length;
    return [page < 0 ? preview.pages.length : page, c.kind === 'notes' ? 1e6 : c.kind === 'doc' ? 2e6 : depthIndex(preview, c.nodeId), c.hunk?.bStart ?? 0];
  };
  changes.sort((x, y) => { const a = order(x), b = order(y); return a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!; });
  // Nothing the page can point at (a layout pass that moved nothing visible): still one change to keep or undo.
  if (!changes.length && tx.ops.length) changes.push({ id: '', kind: 'doc', nodeId: '*', where: 'Layout', before: '', after: tx.label ?? 'DaFellow’s change' });
  changes.forEach((c, i) => { c.id = `c${i + 1}`; });
  return changes.length ? { tx, original, preview, inverse: applied.inverse, changes } : null;
}

/** Document order of a box: its position in a depth-first walk of the pages. */
function depthIndex(doc: PageDoc, id: string) {
  let n = 0, found = -1;
  const walk = (ids: readonly string[]) => {
    for (const x of ids) {
      if (found >= 0) return;
      if (x === id) { found = n; return; }
      n++;
      const node = doc.nodes[x];
      if (node?.type === 'frame') walk(node.children);
    }
  };
  walk(doc.pages);
  return found < 0 ? n : found;
}

/* ---------------------------------------------------------------- undoing */

const inverseTargets = (op: PageOp) => (op.op === 'insert' ? [op.nodes[0]!.id] : op.op === 'notes' ? [op.page] : op.op === 'meta' || op.op === 'theme' || op.op === 'refs' ? [PAGES] : [op.id]);

/**
 * Operations that, applied to the proposal's result, put back every undone change exactly: your words over DaFellow's
 * (right to left, so earlier offsets hold), a whole box from the proposal's own inverse, a note or the title as it was.
 */
export function undoOps(r: PageReview, decisions: Record<string, ReviewDecision>, onto: PageDoc = r.preview): PageOp[] {
  const undone = r.changes.filter((c) => decisions[c.id] === 'undone');
  if (!undone.length) return [];
  const ops: PageOp[] = [];
  const byNode = new Map<string, PageChange[]>();
  for (const c of undone) if (c.kind === 'text') byNode.set(c.nodeId, [...(byNode.get(c.nodeId) ?? []), c]);
  for (const [id, list] of byNode) {
    const all = r.changes.filter((c) => c.kind === 'text' && c.nodeId === id);
    const was = r.original.nodes[id] as TextNode | undefined;
    // Every run in the box undone: the box's exact original words and formatting.
    if (was && list.length === all.length) { ops.push({ op: 'setText', id, content: was.content }); continue; }
    for (const c of [...list].sort((x, y) => y.hunk!.bStart - x.hunk!.bStart)) {
      const h = c.hunk!;
      ops.push({ op: 'replaceText', id, start: h.bStart, end: h.bEnd, quote: h.added, text: h.removed });
    }
  }
  const whole = new Set(undone.filter((c) => c.kind !== 'text').map((c) => c.nodeId));
  if (whole.has('*')) return [...r.inverse];
  if (whole.size) {
    // Inverse ops for a box undo the whole proposal's work on it; a nested insert goes with its box.
    for (const op of r.inverse) if (inverseTargets(op).some((t) => whole.has(t))) ops.push(op);
  }
  void onto;
  return ops;
}

/**
 * G5 · Undo on the fellow's line: from what the student decided back to the page before DaFellow's proposal. The
 * proposal's own inverse does it, less what was already put back whole (it is there already).
 */
export function revertOps(r: PageReview, decisions: Record<string, ReviewDecision>): PageOp[] {
  const back = new Set(r.changes.filter((c) => c.kind !== 'text' && decisions[c.id] === 'undone').map((c) => c.nodeId));
  if (back.has('*')) return [];
  return r.inverse.filter((op) => !inverseTargets(op).some((t) => back.has(t)));
}

export function undoTransaction(r: PageReview, decisions: Record<string, ReviewDecision>, onto: PageDoc): PageTransaction | null {
  const ops = undoOps(r, decisions, onto);
  return ops.length ? transaction(onto, ops, { actor: { kind: 'student' }, label: 'Put back your words' }) : null;
}

/* ------------------------------------------------------------------ view */

// Your words struck through in grey, DaFellow's in forest on a light wash. The change in focus differs by one bit of
// colour so the page can find it on screen for its ✓ ✕; it looks the same.
export const REVIEW_WASH = '#dcefe2', REVIEW_WASH_FOCUS = '#dcefe3';
const STRUCK = '#8a908b', STRUCK_FOCUS = '#8a908c', NEW_INK = '#1e5b3f';
const struck = (focus: boolean): RichMark[] => [{ type: 'strike' }, { type: 'textStyle', attrs: { color: focus ? STRUCK_FOCUS : STRUCK } }];
const fresh = (focus: boolean): RichMark[] => [{ type: 'highlight', attrs: { color: focus ? REVIEW_WASH_FOCUS : REVIEW_WASH } }, { type: 'textStyle', attrs: { color: NEW_INK } }];

/** One text box as the review shows it: DaFellow's formatting kept, each run struck/new, kept or put back. */
function markedText(r: PageReview, id: string, decisions: Record<string, ReviewDecision>, focus: string | null): RichText | null {
  const now = r.preview.nodes[id] as TextNode | undefined;
  if (!now) return null;
  let content: RichText = now.content as RichText;
  const runs = r.changes.filter((c) => c.kind === 'text' && c.nodeId === id).sort((x, y) => y.hunk!.bStart - x.hunk!.bStart);
  for (const c of runs) {
    const h = c.hunk!, d = decisions[c.id], on = c.id === focus;
    if (d === 'kept') continue;
    if (d === 'undone') { content = replaceRange(content, h.bStart, h.bEnd, h.added, h.removed) ?? content; continue; }
    let next: RichText | null = content;
    if (h.added) for (const mark of fresh(on)) next = next && toggleMarkRange(next, h.bStart, h.bEnd, h.added, mark, true);
    // Your words, struck, just before DaFellow's, with a space between them as the board shows (display only).
    const gap = h.added && !/\s$/.test(h.removed) && !/^\s/.test(h.added) ? ' ' : '';
    if (next && h.removed) next = insertInline(next, h.bStart, [{ type: 'text', text: h.removed.replace(/\s*\n+\s*/g, ' '), marks: struck(on) }, ...(gap ? [{ type: 'text', text: gap }] : [])]);
    if (!next) { const was = r.original.nodes[id]; return was?.type === 'text' ? diffPreview(was.content, now.content) ?? (now.content as RichText) : (now.content as RichText); }
    content = next;
  }
  return content;
}

/** The page the student sees while deciding: undone boxes put back, every pending run marked in place. */
export function reviewView(r: PageReview, decisions: Record<string, ReviewDecision>, focus: string | null): { doc: PageDoc; proposed: Set<string> } {
  const wholeUndone: Record<string, ReviewDecision> = {};
  for (const c of r.changes) if (c.kind !== 'text') wholeUndone[c.id] = decisions[c.id] ?? 'pending';
  const tx = undoTransaction(r, wholeUndone, r.preview);
  let doc = r.preview;
  if (tx) { const back = applyTransaction(r.preview, tx); if (back.ok) doc = back.doc; }
  const nodes = { ...doc.nodes };
  const textBoxes = new Set(r.changes.filter((c) => c.kind === 'text').map((c) => c.nodeId));
  for (const id of textBoxes) {
    const content = markedText(r, id, decisions, focus);
    const node = nodes[id];
    if (content && node?.type === 'text') nodes[id] = { ...node, content };
  }
  // A whole text box still pending shows its rewrite struck/new, as before.
  for (const c of r.changes) {
    if (c.kind !== 'node' || (decisions[c.id] ?? 'pending') !== 'pending') continue;
    const was = r.original.nodes[c.nodeId], now = nodes[c.nodeId];
    if (was?.type === 'text' && now?.type === 'text') { const marked = diffPreview(was.content, now.content); if (marked) nodes[c.nodeId] = { ...now, content: marked }; }
  }
  const proposed = new Set(r.changes.filter((c) => c.kind === 'node' && (decisions[c.id] ?? 'pending') === 'pending' && nodes[c.nodeId]).map((c) => c.nodeId));
  return { doc: { ...doc, nodes }, proposed };
}

/** The section the changes are in, for the composer's line: the nearest heading above the first change, else the title. */
export function reviewTitle(r: PageReview) {
  if (r.original.mode === 'slides') return r.preview.title || 'This deck';
  const first = r.changes.find((c) => c.kind === 'text' || c.kind === 'node');
  if (first) {
    const order: string[] = [];
    const walk = (ids: readonly string[]) => { for (const x of ids) { order.push(x); const n = r.preview.nodes[x]; if (n?.type === 'frame') walk(n.children); } };
    walk(r.preview.pages);
    for (let i = order.indexOf(first.nodeId); i >= 0; i--) {
      const n = r.preview.nodes[order[i]!];
      if (n?.type === 'text' && (n.role === 'heading' || n.role === 'subheading' || n.role === 'title')) {
        const t = words(flat(n.content));
        if (t) return t;
      }
    }
  }
  return r.preview.title || 'This document';
}
