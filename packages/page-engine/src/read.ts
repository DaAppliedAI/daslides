import type { Outline, OutlineItem, OutlineRequest, ReadRequest, ReadResult } from '@da-editor/contract';
import { plainText, quoteAt, wordCount } from '@da-editor/rich-text';
import type { PageDoc, PageNode } from './model';
import { renderNodeHtml, themeCss } from './render';
import { pageOf, subtree } from './tree';

const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n - 1).trimEnd()}…` : text);

function words(doc: PageDoc, id: string): number {
  return subtree(doc, id).reduce((sum, nid) => {
    const node = doc.nodes[nid];
    return sum + (node?.type === 'text' ? wordCount(node.content) : 0);
  }, 0);
}

function describe(node: PageNode): string {
  switch (node.type) {
    case 'frame': {
      const l = node.layout;
      const layout = l.type === 'stack' ? (l.direction === 'vertical' ? 'stack↓' : 'stack→') : l.type === 'grid' ? `grid ${l.columns.length}col` : 'free';
      return `${node.role ?? 'frame'} ${layout}`;
    }
    case 'text': return node.role;
    case 'image': return 'image';
    case 'shape': return node.shape;
    case 'graphic': return 'graphic';
  }
}

/** Token-efficient structure: ids, kinds, names, first words, word counts. */
export function outline(doc: PageDoc, request: OutlineRequest = {}): Outline {
  const depth = request.depth ?? 4;
  const maxItems = request.maxItems ?? 400;
  let count = 0;
  let truncated = false;
  const lines: string[] = [`${doc.title} — ${doc.mode}, ${doc.size.width}×${doc.size.height}px, ${doc.pages.length} page${doc.pages.length === 1 ? '' : 's'}, theme ${doc.theme.name}, rev ${doc.revision}`];

  const build = (id: string, level: number, pageNo?: number): OutlineItem | null => {
    const node = doc.nodes[id];
    if (!node) return null;
    if (count >= maxItems) {
      truncated = true;
      return null;
    }
    count++;
    const item: OutlineItem = { id, kind: node.type, label: node.type === 'frame' && node.role === 'page' ? `page ${pageNo}` : (node.name ?? describe(node)) };
    const lock = node.locked ? ' 🔒' : '';
    const indent = '  '.repeat(level);
    if (node.type === 'text') {
      const text = plainText(node.content).replace(/\s+/g, ' ').trim();
      item.summary = clip(text, 80);
      item.words = wordCount(node.content);
      lines.push(`${indent}${id} ${node.role}${node.name ? ` "${node.name}"` : ''}${lock}: ${text ? JSON.stringify(clip(text, 80)) : '(empty)'}${item.words > 14 ? ` (${item.words}w)` : ''}`);
    } else if (node.type === 'frame') {
      const w = words(doc, id);
      item.words = w;
      lines.push(`${indent}${id} ${node.role === 'page' ? `page ${pageNo}` : describe(node)}${node.name ? ` "${node.name}"` : ''}${lock}${w ? ` (${w}w)` : ''}`);
      if (level + 1 > depth) {
        const hidden = subtree(doc, id).length - 1;
        if (hidden) {
          item.collapsed = hidden;
          lines.push(`${indent}  … ${hidden} nodes`);
          truncated = true;
        }
      } else {
        item.children = node.children.map((child) => build(child, level + 1)).filter((x): x is OutlineItem => !!x);
      }
    } else {
      const extra = node.type === 'image' ? ` alt=${JSON.stringify(clip(node.alt, 60))}` : '';
      lines.push(`${indent}${id} ${describe(node)}${node.name ? ` "${node.name}"` : ''}${extra}${lock}`);
    }
    return item;
  };

  const items = doc.pages.map((page, i) => build(page, 0, i + 1)).filter((x): x is OutlineItem => !!x);
  if (truncated) lines.push('… outline truncated; read a region for detail');
  return { documentId: doc.id, revision: doc.revision, engine: 'dastudio.page', title: doc.title, items, text: lines.join('\n'), truncated };
}

/** Read whole subtrees. Unknown ids throw. */
export function read(doc: PageDoc, request: ReadRequest): ReadResult {
  for (const id of request.ids) if (!doc.nodes[id]) throw new Error(`Unknown node ${id}.`);
  if (request.textCoordinates === 'node_utf16') {
    const node = request.ids.length === 1 && doc.nodes[request.ids[0]!];
    if (request.format !== 'text' || !node || node.type !== 'text') throw Error('Raw node coordinates require exactly one text node.');
    const content = quoteAt(node.content, 0, Number.MAX_SAFE_INTEGER), max = request.maxChars ?? 60_000;
    return { documentId: doc.id, revision: doc.revision, format: 'text', textCoordinates: 'node_utf16', content: content.slice(0, max), nodeRevisions: { [node.id]: doc.revs[node.id] ?? 0 }, truncated: content.length > max };
  }
  const included: string[] = [];
  for (const id of request.ids) for (const nid of subtree(doc, id)) if (!included.includes(nid)) included.push(nid);
  const nodeRevisions = Object.fromEntries(included.map((id) => [id, doc.revs[id] ?? 0]));
  let content: string;
  if (request.format === 'json') {
    content = JSON.stringify(Object.fromEntries(included.map((id) => [id, doc.nodes[id]])));
  } else if (request.format === 'html') {
    const roles = new Set(included.map((id) => doc.nodes[id]).filter((n) => n?.type === 'text').map((n) => (n as Extract<PageNode, { type: 'text' }>).role));
    const body = request.ids.map((id) => renderNodeHtml(doc, id, {}, doc.pages.indexOf(pageOf(doc, id) ?? '') + 1)).join('\n');
    content = `<style>\n${themeCss(doc.theme, '.dfp-doc', [...roles])}\n</style>\n${body}`;
  } else {
    content = request.ids
      .flatMap((id) => subtree(doc, id))
      .map((id) => doc.nodes[id])
      .filter((n): n is Extract<PageNode, { type: 'text' }> => n?.type === 'text')
      .map((n) => (['display', 'title', 'heading', 'subheading'].includes(n.role) ? `# ${plainText(n.content)}` : plainText(n.content)))
      .join('\n\n');
  }
  const max = request.maxChars ?? 60_000;
  const truncated = content.length > max;
  return { documentId: doc.id, revision: doc.revision, format: request.format, content: truncated ? content.slice(0, max) : content, nodeRevisions, truncated };
}
