import type { RichText } from '@da-editor/rich-text';
import type { FrameNode, PageDoc, PageNode, TextNode, TextRole } from './model';
import type { PageOp } from './ops';
import { PAGES, childrenOf, parentOf, subtree } from './tree';

export function newNodeId(kind: string) {
  return `${kind}${Math.random().toString(36).slice(2, 8)}`;
}

/** Copy a subtree with fresh ids. Root first, as `insert` expects. */
export function cloneSubtree(doc: PageDoc, id: string, makeId: (kind: string) => string = newNodeId): PageNode[] {
  const ids = subtree(doc, id);
  const map = new Map(ids.map((old) => [old, makeId(doc.nodes[old]!.type[0]!)]));
  return ids.map((old) => {
    const node = structuredClone(doc.nodes[old]!) as PageNode;
    node.id = map.get(old)!;
    if (node.type === 'frame') node.children = node.children.map((c) => map.get(c)!);
    return node;
  });
}

export function duplicateOps(doc: PageDoc, id: string): { ops: PageOp[]; newId: string } {
  const parent = parentOf(doc, id)!;
  const index = childrenOf(doc, parent).indexOf(id);
  const nodes = cloneSubtree(doc, id);
  const root = nodes[0]!;
  if (root.style.pin) root.style = { ...root.style, pin: { ...root.style.pin, ...(root.style.pin.top !== undefined ? { top: root.style.pin.top + 16 } : {}), ...(root.style.pin.left !== undefined ? { left: root.style.pin.left + 16 } : {}) } };
  return { ops: [{ op: 'insert', parent, index: index + 1, nodes }], newId: root.id };
}

/** Move a node one step among its siblings. */
export function nudgeOps(doc: PageDoc, id: string, delta: -1 | 1): PageOp[] | null {
  const parent = parentOf(doc, id);
  if (!parent) return null;
  const siblings = childrenOf(doc, parent);
  const index = siblings.indexOf(id);
  const target = index + delta;
  if (target < 0 || target >= siblings.length) return null;
  return [{ op: 'move', id, parent, index: target }];
}

export function textNode(role: TextRole, content: RichText, extra: Partial<TextNode> = {}): TextNode {
  return { id: newNodeId('t'), type: 'text', role, style: {}, text: {}, content, ...extra };
}

/** A new page that repeats the source page's header/footer chrome. */
export function pageLike(doc: PageDoc, pageId: string): { nodes: PageNode[]; pageId: string; flowIndex: number } {
  const page = doc.nodes[pageId] as FrameNode;
  const nodes: PageNode[] = [];
  const children: string[] = [];
  let flowIndex = 0;
  for (const child of page.children) {
    const node = doc.nodes[child]!;
    const chrome = node.type === 'frame' && (node.role === 'header' || node.role === 'footer');
    const pinnedDecor = !!node.style.pin && node.type !== 'text';
    if (!chrome && !pinnedDecor) continue;
    const copy = cloneSubtree(doc, child);
    nodes.push(...copy);
    children.push(copy[0]!.id);
    if (node.type === 'frame' && node.role === 'header') flowIndex = children.length;
  }
  const id = newNodeId('p');
  return { nodes: [{ ...structuredClone(page), id, children }, ...nodes], pageId: id, flowIndex };
}

export function insertPageOps(doc: PageDoc, afterPage: string): { ops: PageOp[]; pageId: string } {
  const { nodes, pageId } = pageLike(doc, afterPage);
  return { ops: [{ op: 'insert', parent: PAGES, index: doc.pages.indexOf(afterPage) + 1, nodes }], pageId };
}
