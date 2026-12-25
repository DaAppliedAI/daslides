import { readActor } from '@da-editor/contract';
import { z } from 'zod';
import type { ApplyResult, Diagnostic, Transaction } from '@da-editor/contract';
import { replaceRange, toggleMarkRange, type RichMark, type RichText } from '@da-editor/rich-text';
import { citeStyles, referenceSchema, type CiteStyle, type Reference } from '@da-editor/citations';
import { idSchema, layoutSchema, pageNodeSchema, sizeSchema, themeSchema, type PageDoc, type PageNode, type Theme } from './model';
import { PAGES, childrenOf, isDescendant, parentOf, subtree } from './tree';

/* -------------------------------------------------------------- operations */

const markSchema = z.strictObject({ type: z.string().min(1).max(40), attrs: z.record(z.string(), z.unknown()).optional() });
const patchValue = z.unknown();

export const pageOpSchema = z.discriminatedUnion('op', [
  /** Insert a subtree: `nodes[0]` is its root; the rest are its descendants. Parent `$pages` inserts a page. */
  z.strictObject({ op: z.literal('insert'), parent: z.string(), index: z.number().int().min(0), nodes: z.array(pageNodeSchema).min(1).max(2000) }),
  z.strictObject({ op: z.literal('remove'), id: idSchema }),
  /** Index counts positions after the node is removed from its old place. */
  z.strictObject({ op: z.literal('move'), id: idSchema, parent: z.string(), index: z.number().int().min(0) }),
  /**
   * Shallow update. `style` and `text` merge key by key (null removes a key).
   * `layout` merges when the type is unchanged and replaces when it changes.
   */
  z.strictObject({ op: z.literal('update'), id: idSchema, set: z.record(z.string(), patchValue) }),
  z.strictObject({ op: z.literal('setText'), id: idSchema, content: z.custom<RichText>() }),
  z.strictObject({ op: z.literal('replaceText'), id: idSchema, start: z.number().int().min(0), end: z.number().int().min(0), quote: z.string(), text: z.string().max(100_000) }),
  z.strictObject({ op: z.literal('formatText'), id: idSchema, start: z.number().int().min(0), end: z.number().int().min(0), quote: z.string(), mark: markSchema, on: z.boolean() }),
  z.strictObject({ op: z.literal('theme'), theme: themeSchema }),
  z.strictObject({ op: z.literal('meta'), title: z.string().max(200).optional(), size: z.strictObject({ width: z.number(), height: z.number() }).optional(), citeStyle: z.enum(citeStyles).optional() }),
  /** Add, replace (record) or remove (null) references. */
  z.strictObject({ op: z.literal('refs'), set: z.record(idSchema, referenceSchema.nullable()) }),
  z.strictObject({ op: z.literal('notes'), page: idSchema, text: z.string().max(20_000) }),
]);
export type PageOp = z.infer<typeof pageOpSchema>;
export type PageTransaction = Transaction<PageOp>;

const mergeKeys = new Set(['style', 'text']);
const fixedKeys = new Set(['id', 'type', 'children', 'content']);

class OpError extends Error {
  constructor(message: string, readonly nodeId?: string, readonly stale = false) {
    super(message);
  }
}

/* ------------------------------------------------------------------ apply */

type Draft = {
  nodes: Record<string, PageNode>; pages: string[]; theme: Theme; title: string; size: PageDoc['size']; changed: Set<string>; removed: Set<string>;
  refs: Record<string, Reference>; citeStyle: CiteStyle | undefined; notes: Record<string, string>;
};

function setChildren(draft: Draft, parent: string, children: string[]) {
  if (parent === PAGES) {
    draft.pages = children;
    return;
  }
  const node = draft.nodes[parent];
  if (node?.type !== 'frame') throw new OpError('Parent is not a frame.', parent);
  draft.nodes[parent] = { ...node, children };
  draft.changed.add(parent);
}

function view(draft: Draft): PageDoc {
  // Minimal doc view for tree helpers during application.
  return { nodes: draft.nodes, pages: draft.pages } as PageDoc;
}

function requireNode(draft: Draft, id: string) {
  const node = draft.nodes[id];
  if (!node) throw new OpError(`Node ${id} does not exist.`, id, true);
  return node;
}

function assertUnlocked(node: PageNode) {
  if (node.locked) throw new OpError(`"${node.name ?? node.id}" is locked. Unlock it first.`, node.id);
}

function applyOp(draft: Draft, op: PageOp): PageOp {
  switch (op.op) {
    case 'insert': {
      const [root] = op.nodes;
      const ids = new Set(op.nodes.map((n) => n.id));
      if (ids.size !== op.nodes.length) throw new OpError('Inserted ids repeat.');
      for (const id of ids) if (draft.nodes[id]) throw new OpError(`Node ${id} already exists.`, id);
      if (op.parent === PAGES) {
        if (root!.type !== 'frame' || root!.role !== 'page') throw new OpError('Only page frames can be inserted as pages.', root!.id);
      } else {
        const parent = requireNode(draft, op.parent);
        if (parent.type !== 'frame') throw new OpError('Parent is not a frame.', op.parent);
      }
      const siblings = [...childrenOf(view(draft), op.parent)];
      if (op.index > siblings.length) throw new OpError('Insert index is out of range.', op.parent);
      for (const node of op.nodes) {
        draft.nodes[node.id] = node;
        draft.changed.add(node.id);
        draft.removed.delete(node.id);
      }
      // Every inserted node must hang under the inserted root.
      const reachable = new Set(subtree(view(draft), root!.id));
      for (const id of ids) if (!reachable.has(id)) throw new OpError(`Inserted node ${id} is not inside the inserted subtree.`, id);
      siblings.splice(op.index, 0, root!.id);
      setChildren(draft, op.parent, siblings);
      return { op: 'remove', id: root!.id };
    }
    case 'remove': {
      const node = requireNode(draft, op.id);
      assertUnlocked(node);
      const parent = parentOf(view(draft), op.id);
      if (!parent) throw new OpError('Node has no parent.', op.id);
      if (parent === PAGES && draft.pages.length === 1) throw new OpError('A document keeps at least one page.', op.id);
      const ids = subtree(view(draft), op.id);
      const removed = ids.map((id) => draft.nodes[id]!);
      const siblings = [...childrenOf(view(draft), parent)];
      const index = siblings.indexOf(op.id);
      siblings.splice(index, 1);
      setChildren(draft, parent, siblings);
      for (const id of ids) {
        delete draft.nodes[id];
        draft.changed.delete(id);
        draft.removed.add(id);
      }
      return { op: 'insert', parent, index, nodes: removed };
    }
    case 'move': {
      const node = requireNode(draft, op.id);
      assertUnlocked(node);
      const from = parentOf(view(draft), op.id);
      if (!from) throw new OpError('Node has no parent.', op.id);
      const isPage = from === PAGES;
      if (isPage !== (op.parent === PAGES)) throw new OpError('Pages move only among pages.', op.id);
      if (op.parent !== PAGES) {
        const target = requireNode(draft, op.parent);
        if (target.type !== 'frame') throw new OpError('Target is not a frame.', op.parent);
        if (op.parent === op.id || isDescendant(view(draft), op.parent, op.id)) throw new OpError('A node cannot move into itself.', op.id);
      }
      const oldSiblings = [...childrenOf(view(draft), from)];
      const oldIndex = oldSiblings.indexOf(op.id);
      oldSiblings.splice(oldIndex, 1);
      setChildren(draft, from, oldSiblings);
      const newSiblings = [...childrenOf(view(draft), op.parent)];
      if (op.index > newSiblings.length) throw new OpError('Move index is out of range.', op.parent);
      newSiblings.splice(op.index, 0, op.id);
      setChildren(draft, op.parent, newSiblings);
      draft.changed.add(op.id);
      return { op: 'move', id: op.id, parent: from, index: oldIndex };
    }
    case 'update': {
      const node = requireNode(draft, op.id);
      if (node.locked && !(Object.keys(op.set).length === 1 && 'locked' in op.set)) assertUnlocked(node);
      const next: Record<string, unknown> = { ...node };
      const inverse: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(op.set)) {
        if (fixedKeys.has(key)) throw new OpError(`"${key}" cannot be updated with update.`, op.id);
        const current = (node as Record<string, unknown>)[key];
        if (mergeKeys.has(key)) {
          if (!value || typeof value !== 'object') throw new OpError(`"${key}" must be an object.`, op.id);
          const merged: Record<string, unknown> = { ...(current as object) };
          const undo: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(value)) {
            undo[k] = (current as Record<string, unknown> | undefined)?.[k] ?? null;
            if (v === null) delete merged[k];
            else merged[k] = v;
          }
          next[key] = merged;
          inverse[key] = undo;
        } else if (key === 'layout' && node.type === 'frame') {
          const patch = value as Record<string, unknown>;
          if (patch.type && patch.type !== node.layout.type) {
            next.layout = layoutSchema.parse(patch);
            inverse.layout = node.layout;
          } else {
            const merged: Record<string, unknown> = { ...node.layout };
            const undo: Record<string, unknown> = {};
            for (const [k, v] of Object.entries(patch)) {
              if (k === 'type') continue;
              undo[k] = (node.layout as Record<string, unknown>)[k] ?? null;
              if (v === null) delete merged[k];
              else merged[k] = v;
            }
            next.layout = merged;
            inverse.layout = undo;
          }
        } else {
          inverse[key] = current ?? null;
          if (value === null) delete next[key];
          else next[key] = value;
        }
      }
      draft.nodes[op.id] = next as PageNode;
      draft.changed.add(op.id);
      return { op: 'update', id: op.id, set: inverse };
    }
    case 'setText': {
      const node = requireNode(draft, op.id);
      if (node.type !== 'text') throw new OpError('Only text nodes hold text.', op.id);
      assertUnlocked(node);
      draft.nodes[op.id] = { ...node, content: op.content };
      draft.changed.add(op.id);
      return { op: 'setText', id: op.id, content: node.content };
    }
    case 'replaceText':
    case 'formatText': {
      const node = requireNode(draft, op.id);
      if (node.type !== 'text') throw new OpError('Only text nodes hold text.', op.id);
      assertUnlocked(node);
      const content =
        op.op === 'replaceText'
          ? replaceRange(node.content, op.start, op.end, op.quote, op.text)
          : toggleMarkRange(node.content, op.start, op.end, op.quote, op.mark as RichMark, op.on);
      if (!content) throw new OpError('The selected text changed. Read it again before editing.', op.id, true);
      draft.nodes[op.id] = { ...node, content };
      draft.changed.add(op.id);
      return { op: 'setText', id: op.id, content: node.content };
    }
    case 'theme': {
      const previous = draft.theme;
      draft.theme = op.theme;
      return { op: 'theme', theme: previous };
    }
    case 'meta': {
      const inverse: PageOp = { op: 'meta' };
      if (op.title !== undefined) {
        inverse.title = draft.title;
        draft.title = op.title;
      }
      if (op.size) {
        inverse.size = draft.size;
        draft.size = op.size;
      }
      if (op.citeStyle) {
        inverse.citeStyle = draft.citeStyle ?? 'apa';
        draft.citeStyle = op.citeStyle;
      }
      return inverse;
    }
    case 'refs': {
      const inverse: Record<string, Reference | null> = {};
      const next = { ...draft.refs };
      for (const [id, ref] of Object.entries(op.set)) {
        inverse[id] = draft.refs[id] ?? null;
        if (ref) next[id] = { ...ref, id };
        else delete next[id];
      }
      draft.refs = next;
      return { op: 'refs', set: inverse };
    }
    case 'notes': {
      if (!draft.pages.includes(op.page)) throw new OpError('Notes belong to a page.', op.page, true);
      const previous = draft.notes[op.page] ?? '';
      draft.notes = { ...draft.notes, [op.page]: op.text };
      if (!op.text) delete draft.notes[op.page];
      return { op: 'notes', page: op.page, text: previous };
    }
  }
}

/* -------------------------------------------------------------- validation */

export function structureDiagnostics(doc: Pick<PageDoc, 'nodes' | 'pages'>, check: Iterable<string> = Object.keys(doc.nodes)): Diagnostic[] {
  const out: Diagnostic[] = [];
  const error = (message: string, nodeId?: string) => out.push({ code: 'structure', severity: 'error', message, ...(nodeId ? { nodeId } : {}) });
  if (!doc.pages.length) error('A document needs at least one page.');
  const seen = new Set<string>();
  const visit = (id: string, parentLayout: string | null) => {
    const node = doc.nodes[id];
    if (!node) return error(`Missing node ${id}.`, id);
    if (seen.has(id)) return error(`Node ${id} appears twice.`, id);
    seen.add(id);
    if (parentLayout === 'free' && !node.style.pin) error(`Node ${id} sits in a free frame without a position.`, id);
    if (node.type === 'frame') for (const child of node.children) visit(child, node.layout.type);
  };
  for (const page of doc.pages) {
    const node = doc.nodes[page];
    if (node?.type !== 'frame' || node.role !== 'page') error(`Page ${page} is not a page frame.`, page);
    visit(page, null);
  }
  for (const id of Object.keys(doc.nodes)) if (!seen.has(id)) error(`Node ${id} is not attached to any page.`, id);
  for (const id of check) {
    const node = doc.nodes[id];
    if (!node) continue;
    const parsed = pageNodeSchema.safeParse(node);
    if (!parsed.success) error(`${id}: ${parsed.error.issues[0]?.path.join('.') ?? ''} ${parsed.error.issues[0]?.message ?? 'invalid'}`.trim(), id);
  }
  return out;
}

export function staleIds(doc: PageDoc, expect: Record<string, number>) {
  // A node with no recorded revision has never changed: revision 0.
  return Object.entries(expect).filter(([id, rev]) => (doc.revs[id] ?? 0) !== rev).map(([id]) => id);
}

/** Apply a transaction atomically. Never mutates `doc`. */
export function applyTransaction(doc: PageDoc, tx: PageTransaction): ApplyResult<PageDoc, PageOp> {
  if (tx.documentId !== doc.id) return { ok: false, reason: 'invalid', diagnostics: [{ code: 'document', severity: 'error', message: 'Transaction targets another document.' }] };
  if (tx.baseRevision > doc.revision) return { ok: false, reason: 'invalid', diagnostics: [{ code: 'revision', severity: 'error', message: 'Transaction is based on a future revision.' }] };
  const stale = staleIds(doc, tx.expect);
  if (stale.length) return { ok: false, reason: 'stale', staleIds: stale, diagnostics: stale.map((nodeId) => ({ code: 'stale', severity: 'error', nodeId, message: 'This part changed since it was read.' })) };

  const parsedOps: PageOp[] = [];
  for (const op of tx.ops) {
    const parsed = pageOpSchema.safeParse(op);
    if (!parsed.success) return { ok: false, reason: 'invalid', diagnostics: [{ code: 'op', severity: 'error', message: `Invalid operation: ${parsed.error.issues[0]?.message ?? 'unknown'}` }] };
    parsedOps.push(parsed.data);
  }

  const draft: Draft = {
    nodes: { ...doc.nodes }, pages: [...doc.pages], theme: doc.theme, title: doc.title, size: doc.size, changed: new Set(), removed: new Set(),
    refs: doc.refs ?? {}, citeStyle: doc.citeStyle, notes: doc.notes ?? {},
  };
  const inverse: PageOp[] = [];
  const written = new Set<string>();
  try {
    for (const op of parsedOps) {
      // Global metadata and structural writes must never hide behind a selected text edit.
      const targets = op.op === 'theme' ? ['$theme'] : op.op === 'meta' ? ['$document'] : op.op === 'refs' ? ['$references'] : op.op === 'notes' ? [`$notes:${op.page}`]
        : op.op === 'insert' ? [op.parent, ...op.nodes.map(n => n.id)]
        : op.op === 'remove' ? [parentOf(view(draft), op.id) ?? PAGES, ...subtree(view(draft), op.id)]
        : op.op === 'move' ? [op.id, parentOf(view(draft), op.id) ?? PAGES, op.parent] : [op.id];
      inverse.unshift(applyOp(draft, op));
      for (const id of targets) written.add(id);
    }
  } catch (error) {
    if (error instanceof OpError) {
      const diagnostics: Diagnostic[] = [{ code: error.stale ? 'stale' : 'op', severity: 'error', message: error.message, ...(error.nodeId ? { nodeId: error.nodeId } : {}) }];
      return error.stale && error.nodeId ? { ok: false, reason: 'stale', staleIds: [error.nodeId], diagnostics } : { ok: false, reason: 'invalid', diagnostics };
    }
    throw error;
  }

  const problems = structureDiagnostics(draft, draft.changed);
  if (draft.theme !== doc.theme) {
    const theme = themeSchema.safeParse(draft.theme);
    if (!theme.success) problems.push({ code: 'theme', severity: 'error', message: 'Invalid theme.' });
  }
  if (problems.length) return { ok: false, reason: 'invalid', diagnostics: problems };

  for (const id of written) if (!draft.removed.has(id)) draft.changed.add(id);

  const revision = doc.revision + 1;
  const revs = { ...doc.revs };
  for (const id of draft.removed) delete revs[id];
  for (const id of draft.changed) revs[id] = revision;
  const next: PageDoc = { ...doc, nodes: draft.nodes, pages: draft.pages, theme: draft.theme, title: draft.title, size: draft.size, revs, revision };
  if (Object.keys(draft.refs).length) next.refs = draft.refs;
  else delete next.refs;
  if (draft.citeStyle) next.citeStyle = draft.citeStyle;
  if (Object.keys(draft.notes).length) next.notes = draft.notes;
  else delete next.notes;
  return { ok: true, doc: next, inverse, changed: [...draft.changed, ...draft.removed], written: [...written], warnings: [] };
}

/* ----------------------------------------------------------- conveniences */

let counter = 0;
export function txId() {
  counter = (counter + 1) % 1_000_000;
  return `tx${Date.now().toString(36)}${counter.toString(36)}`;
}

export function transaction(doc: PageDoc, ops: PageOp[], options: Partial<Omit<PageTransaction, 'ops' | 'documentId'>> = {}): PageTransaction {
  return {
    id: options.id ?? txId(),
    documentId: doc.id,
    baseRevision: options.baseRevision ?? doc.revision,
    expect: options.expect ?? {},
    actor: readActor(options.actor ?? { kind: 'person' }),
    ops,
    ...(options.label ? { label: options.label } : {}),
    ...(options.group ? { group: options.group } : {}),
  };
}

export { sizeSchema };
