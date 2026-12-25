import type { Diagnostic } from '@da-editor/contract';
import { compileFragment } from './compile';
import { parentLayout } from './css';
import type { FrameNode, PageDoc, PageNode } from './model';
import type { PageOp } from './ops';
import { childrenOf, parentOf, subtree } from './tree';

const skip = new Set(['id', 'type', 'children', 'content']);
const merged = new Set(['style', 'text']);

function sameJson(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function updateFor(before: PageNode, after: PageNode): PageOp | null {
  const set: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    if (skip.has(key)) continue;
    const a = (before as Record<string, unknown>)[key], b = (after as Record<string, unknown>)[key];
    if (sameJson(a, b)) continue;
    if (merged.has(key)) {
      const patch: Record<string, unknown> = {};
      const ao = (a ?? {}) as Record<string, unknown>, bo = (b ?? {}) as Record<string, unknown>;
      for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) if (!sameJson(ao[k], bo[k])) patch[k] = bo[k] ?? null;
      set[key] = patch;
    } else if (key === 'layout' && before.type === 'frame' && after.type === 'frame' && before.layout.type === after.layout.type) {
      const patch: Record<string, unknown> = {};
      const ao = before.layout as Record<string, unknown>, bo = after.layout as Record<string, unknown>;
      for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) if (k !== 'type' && !sameJson(ao[k], bo[k])) patch[k] = bo[k] ?? null;
      set.layout = patch;
    } else {
      set[key] = b ?? null;
    }
  }
  return Object.keys(set).length ? { op: 'update', id: before.id, set } : null;
}

/**
 * Turn rewritten HTML for one region into minimal operations.
 * Nodes keep identity through `data-id`; unchanged nodes produce no operations.
 */
export function diffRegion(doc: PageDoc, regionId: string, html: string): { ops: PageOp[]; diagnostics: Diagnostic[]; expect: Record<string, number> } {
  const region = doc.nodes[regionId];
  if (!region) throw new Error(`Unknown node ${regionId}.`);
  const parent = parentOf(doc, regionId)!;
  const regionIds = new Set(subtree(doc, regionId));
  const reserved = new Set(Object.keys(doc.nodes).filter((id) => !regionIds.has(id)));
  const fragment = compileFragment(html, { theme: doc.theme, parentLayout: parentLayout(doc, parent), pageWidth: doc.size.width, reservedIds: reserved });
  const next = fragment.nodes;
  const nextParent = new Map<string, string>();
  for (const node of Object.values(next)) if (node.type === 'frame') for (const child of node.children) nextParent.set(child, node.id);

  const exists = (id: string) => regionIds.has(id);
  const ops: PageOp[] = [];
  const insertAt = childrenOf(doc, parent).indexOf(regionId);

  // 1. Insert brand-new subtrees, carrying only their new descendants.
  const newRoots = Object.keys(next).filter((id) => !exists(id) && (!nextParent.has(id) || exists(nextParent.get(id)!)));
  const fragmentRoots = new Set(fragment.roots);
  let rootSlot = insertAt + 1;
  for (const id of newRoots) {
    const nodes: PageNode[] = [];
    const visit = (nid: string) => {
      const node = next[nid]!;
      if (exists(nid)) return;
      nodes.push(node.type === 'frame' ? { ...node, children: node.children.filter((c) => !exists(c)) } : node);
      if (node.type === 'frame') node.children.forEach(visit);
    };
    visit(id);
    const target = fragmentRoots.has(id) ? parent : nextParent.get(id)!;
    const index = target === parent ? rootSlot++ : childrenOf(doc, target).length;
    ops.push({ op: 'insert', parent: target, index: target === parent ? Math.min(index, childrenOf(doc, parent).length) : 0, nodes });
  }

  // 2. Put every surviving node under its new parent, in order (frames top-down).
  const order: Array<{ frame: string; children: string[] }> = [];
  const collect = (id: string) => {
    const node = next[id];
    if (node?.type !== 'frame') return;
    order.push({ frame: id, children: node.children });
    node.children.forEach(collect);
  };
  fragment.roots.forEach(collect);
  for (const { frame, children } of order) children.forEach((child, index) => {
    if (exists(child)) ops.push({ op: 'move', id: child, parent: frame, index });
  });
  fragment.roots.forEach((root, i) => {
    if (exists(root) && root !== regionId) ops.push({ op: 'move', id: root, parent, index: insertAt + 1 + i });
  });

  // 3. Remove what the rewrite dropped (top-most first).
  const kept = new Set(Object.keys(next).filter(exists));
  const doomed = [...regionIds].filter((id) => !kept.has(id));
  const topMost = doomed.filter((id) => !doomed.includes(parentOf(doc, id) ?? ''));
  for (const id of topMost) ops.push({ op: 'remove', id });

  // 4. Property and text updates for nodes that survived.
  for (const id of kept) {
    const before = doc.nodes[id]!, after = next[id]!;
    if (before.type !== after.type) continue;
    const update = updateFor(before, after);
    if (update) ops.push(update);
    if (before.type === 'text' && after.type === 'text' && !sameJson(before.content, after.content)) ops.push({ op: 'setText', id, content: after.content });
    if (before.type === 'frame' && after.type === 'frame' && sameJson(before.children, (after as FrameNode).children)) {
      // Children order unchanged: drop redundant moves for this frame.
      for (let i = ops.length - 1; i >= 0; i--) {
        const op = ops[i]!;
        if (op.op === 'move' && op.parent === id && before.children[op.index] === op.id) ops.splice(i, 1);
      }
    }
  }
  const expect = Object.fromEntries([...regionIds].map((id) => [id, doc.revs[id] ?? 0]));
  return { ops, diagnostics: fragment.diagnostics, expect };
}
