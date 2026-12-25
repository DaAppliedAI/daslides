import type { PageDoc, PageNode } from './model';

export const PAGES = '$pages';

const parentCache = new WeakMap<PageDoc['nodes'], Map<string, string>>();

/** Child id → parent id (`$pages` for pages). Cached per immutable node map. */
export function parents(doc: PageDoc): Map<string, string> {
  let map = parentCache.get(doc.nodes);
  if (map) return map;
  map = new Map();
  for (const id of doc.pages) map.set(id, PAGES);
  for (const node of Object.values(doc.nodes)) if (node.type === 'frame') for (const child of node.children) map.set(child, node.id);
  parentCache.set(doc.nodes, map);
  return map;
}

export function parentOf(doc: PageDoc, id: string): string | undefined {
  return parents(doc).get(id);
}

export function childrenOf(doc: PageDoc, id: string): readonly string[] {
  if (id === PAGES) return doc.pages;
  const node = doc.nodes[id];
  return node?.type === 'frame' ? node.children : [];
}

/** Pre-order ids of a subtree, root first. */
export function subtree(doc: PageDoc, id: string): string[] {
  const out: string[] = [];
  const visit = (current: string) => {
    out.push(current);
    for (const child of childrenOf(doc, current)) visit(child);
  };
  visit(id);
  return out;
}

export function pageOf(doc: PageDoc, id: string): string | undefined {
  let current: string | undefined = id;
  const map = parents(doc);
  while (current) {
    const parent = map.get(current);
    if (parent === PAGES) return current;
    current = parent;
  }
  return undefined;
}

export function ancestors(doc: PageDoc, id: string): string[] {
  const out: string[] = [];
  const map = parents(doc);
  let current = map.get(id);
  while (current && current !== PAGES) {
    out.push(current);
    current = map.get(current);
  }
  return out;
}

export function isDescendant(doc: PageDoc, id: string, of: string) {
  return ancestors(doc, id).includes(of);
}

export function walk(doc: PageDoc, visit: (node: PageNode, depth: number, parent: string) => void | false) {
  const go = (id: string, depth: number, parent: string) => {
    const node = doc.nodes[id];
    if (!node) return;
    if (visit(node, depth, parent) === false) return;
    if (node.type === 'frame') for (const child of node.children) go(child, depth + 1, id);
  };
  for (const page of doc.pages) go(page, 0, PAGES);
}
