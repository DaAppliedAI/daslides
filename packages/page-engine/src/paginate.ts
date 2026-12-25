import type { RichText } from '@da-editor/rich-text';
import type { PageMeasure } from './checks';
import { pageLike } from './edit';
import type { FrameNode, PageDoc, TextNode } from './model';
import type { PageOp } from './ops';
import { PAGES } from './tree';

const keepWithNext = new Set(['display', 'title', 'heading', 'subheading', 'label']);
/** Pages created by pagination carry this name, so later overflow continues onto them. */
export const CONTINUED = 'Continued page';

/**
 * Report pagination policy. Given real measurements of one overflowing page, returns the
 * operations that move overflow onto the next page (creating one with the same chrome),
 * splitting a long text box between paragraphs and keeping headings with what follows.
 * Slides never paginate; they report overflow instead.
 */
export function paginateOps(doc: PageDoc, measure: PageMeasure): PageOp[] | null {
  if (doc.mode !== 'report') return null;
  const { flow, limit, pageId } = measure;
  // A pixel of tolerance absorbs sub-pixel rounding; real overflow is far larger.
  const firstOver = flow.findIndex((f) => f.bottom > limit + 1);
  if (firstOver < 0) return null;

  const ops: PageOp[] = [];
  const moving: string[] = [];
  let splitTail: TextNode | null = null;
  const over = flow[firstOver]!;
  const overNode = doc.nodes[over.id];

  // Split a multi-paragraph text box between paragraphs when part of it fits.
  if (overNode?.type === 'text' && over.paragraphs && over.paragraphs.length > 1) {
    const fit = over.paragraphs.filter((p) => p.bottom <= limit + 0.5).length;
    const blocks = overNode.content.content ?? [];
    if (fit > 0 && fit < blocks.length) {
      const head: RichText = { type: 'doc', content: blocks.slice(0, fit) };
      const tail: RichText = { type: 'doc', content: blocks.slice(fit) };
      ops.push({ op: 'setText', id: overNode.id, content: head });
      splitTail = { ...structuredClone(overNode), id: `${overNode.id.slice(0, 50)}c${Math.random().toString(36).slice(2, 6)}`, content: tail };
      if (splitTail.style.margin) splitTail.style = { ...splitTail.style, margin: [0, splitTail.style.margin[1], splitTail.style.margin[2], splitTail.style.margin[3]] };
    }
  }

  let start = splitTail ? firstOver + 1 : firstOver;
  // Keep headings with the content that follows them.
  while (start > 0 && start <= flow.length) {
    const before = doc.nodes[flow[start - 1]!.id];
    const next = flow[start];
    if (!before || before.type !== 'text' || !keepWithNext.has(before.role) || (!next && !splitTail)) break;
    if (start - 1 === 0) break;
    start--;
  }
  for (let i = start; i < flow.length; i++) moving.push(flow[i]!.id);
  if (!moving.length && !splitTail) return null;
  if (start === 0 && !splitTail) return null; // Nothing fits on this page; moving everything only creates an empty page.

  // Continue on the following page when it is a continuation page; otherwise create one.
  const pageIndex = doc.pages.indexOf(pageId);
  const nextId = doc.pages[pageIndex + 1];
  let targetPage: string;
  let index: number;
  const next = nextId ? (doc.nodes[nextId] as FrameNode) : null;
  const isContinuation = !!next && next.name === CONTINUED;
  if (next && isContinuation) {
    targetPage = next.id;
    const headerAt = next.children.findIndex((c) => (doc.nodes[c] as FrameNode | undefined)?.role === 'header');
    index = headerAt + 1;
  } else {
    const created = pageLike(doc, pageId);
    (created.nodes[0] as FrameNode).name = CONTINUED;
    ops.push({ op: 'insert', parent: PAGES, index: pageIndex + 1, nodes: created.nodes });
    targetPage = created.pageId;
    index = created.flowIndex;
  }
  if (splitTail) {
    ops.push({ op: 'insert', parent: targetPage, index, nodes: [splitTail] });
    index++;
  }
  for (const id of moving) {
    ops.push({ op: 'move', id, parent: targetPage, index });
    index++;
  }
  return ops;
}
