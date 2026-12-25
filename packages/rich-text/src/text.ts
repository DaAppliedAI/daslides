import { Fragment, Slice, type Node as PMNode, type Mark as PMMark } from '@tiptap/pm/model';
import { Transform } from '@tiptap/pm/transform';
import { colorPattern, cssColor, richTextSchema, textStyleCss, type FieldName, type TextStyleAttrs } from './schema';

/** Stored ProseMirror JSON for one rich-text body. */
export type RichMark = { type: string; attrs?: Record<string, unknown> };
export type RichNode = { type: string; attrs?: Record<string, unknown>; content?: RichNode[]; text?: string; marks?: RichMark[] };
export type RichText = RichNode & { type: 'doc' };

const LEAF = '￼';

export function parseRichText(json: unknown): PMNode {
  const node = richTextSchema.nodeFromJSON(json);
  if (node.type.name !== 'doc') throw new Error('Rich text must be a doc.');
  node.check();
  return node;
}

export function isRichText(json: unknown): json is RichText {
  try {
    parseRichText(json);
    return true;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------ builders */

export const rt = {
  doc: (...content: RichNode[]): RichText => ({ type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] }),
  p: (...content: RichNode[]): RichNode => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' }),
  h: (level: 1 | 2 | 3 | 4, ...content: RichNode[]): RichNode => ({ type: 'heading', attrs: { level }, ...(content.length ? { content } : {}) }),
  text: (text: string, marks?: RichMark[]): RichNode => (marks?.length ? { type: 'text', text, marks } : { type: 'text', text }),
  field: (name: FieldName): RichNode => ({ type: 'field', attrs: { name } }),
};

/** Plain paragraphs → rich text. Blank lines separate paragraphs. */
export function richFromPlain(text: string): RichText {
  const paras = text.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return rt.doc(...paras.map((p) => rt.p(...p.split('\n').flatMap((line, i) => (i ? [{ type: 'hardBreak' }, rt.text(line)] : line ? [rt.text(line)] : [])))));
}

/* ------------------------------------------------------- text space map */

type Piece = { textStart: number; textEnd: number; pos: number; isText: boolean };
type Block = { textStart: number; textEnd: number; contentStart: number; contentEnd: number; pieces: Piece[] };

/**
 * The anchor text space: blocks joined by "\n", hard breaks are "\n",
 * citations and fields are U+FFFC. Offsets are UTF-16 indices into that string.
 */
export function flatten(doc: PMNode) {
  let text = '';
  const blocks: Block[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (blocks.length) text += '\n';
    const block: Block = { textStart: text.length, textEnd: text.length, contentStart: pos + 1, contentEnd: pos + 1 + node.content.size, pieces: [] };
    node.forEach((child, offset) => {
      const at = pos + 1 + offset;
      const value = child.isText ? (child.text ?? '') : child.type.name === 'hardBreak' ? '\n' : LEAF;
      block.pieces.push({ textStart: text.length, textEnd: text.length + value.length, pos: at, isText: child.isText });
      text += value;
    });
    block.textEnd = text.length;
    blocks.push(block);
    return false;
  });
  return { text, blocks };
}

function toPos(blocks: Block[], offset: number, bias: 'start' | 'end'): number | null {
  // Offsets on a block boundary belong to the end of the previous block ('end') or start of the next ('start').
  const candidates = blocks.filter((b) => offset >= b.textStart && offset <= b.textEnd);
  const block = bias === 'start' ? candidates[candidates.length - 1] : candidates[0];
  if (!block) return null;
  if (offset === block.textStart) return block.contentStart;
  if (offset === block.textEnd) return block.contentEnd;
  for (const piece of block.pieces) {
    if (offset >= piece.textStart && offset < piece.textEnd) {
      if (!piece.isText) return offset === piece.textStart ? piece.pos : null; // never split an atom
      return piece.pos + (offset - piece.textStart);
    }
    if (offset === piece.textEnd) return piece.pos + (piece.isText ? piece.textEnd - piece.textStart : 1);
  }
  return null;
}

export function resolveRange(doc: PMNode, start: number, end: number): { from: number; to: number } | null {
  if (start > end || start < 0) return null;
  const { blocks } = flatten(doc);
  const from = toPos(blocks, start, 'start'), to = toPos(blocks, end, 'end');
  return from === null || to === null || from > to ? null : { from, to };
}

/** Editor position → anchor text offset (inverse of resolveRange). */
export function toOffset(doc: PMNode, pos: number): number {
  const { blocks } = flatten(doc);
  let best = 0;
  for (const block of blocks) {
    if (pos < block.contentStart) break;
    if (pos <= block.contentEnd) {
      for (const piece of block.pieces) {
        const size = piece.isText ? piece.textEnd - piece.textStart : 1;
        if (pos <= piece.pos) return piece.textStart;
        if (pos <= piece.pos + size) return piece.textStart + Math.min(pos - piece.pos, piece.textEnd - piece.textStart);
      }
      return block.textEnd;
    }
    best = block.textEnd;
  }
  return best;
}

export function plainText(json: unknown) {
  return flatten(parseRichText(json)).text.replaceAll(LEAF, '');
}
export function wordCount(json: unknown) {
  const text = plainText(json).trim();
  return text ? text.split(/\s+/).length : 0;
}
/** Quote check against the anchor text space. */
export function quoteAt(json: unknown, start: number, end: number) {
  return flatten(parseRichText(json)).text.slice(start, end);
}

/**
 * Replace an exact range. Returns null when the quote no longer matches —
 * callers must re-read, never guess a new location.
 * Newlines in `text` become paragraph breaks; marks at the range start are kept.
 */
export function replaceRange(json: unknown, start: number, end: number, quote: string, text: string): RichText | null {
  const doc = parseRichText(json);
  if (flatten(doc).text.slice(start, end) !== quote) return null;
  const range = resolveRange(doc, start, end);
  if (!range) return null;
  const marks = marksAt(doc, range.from, range.to > range.from);
  const tr = new Transform(doc);
  const lines = text.split(/\n+/);
  if (lines.length === 1) {
    if (text) tr.replaceWith(range.from, range.to, richTextSchema.text(text, marks));
    else tr.delete(range.from, range.to);
  } else {
    const paragraphs = lines.map((line) => richTextSchema.nodes.paragraph.create(null, line ? richTextSchema.text(line, marks) : null));
    tr.replace(range.from, range.to, new Slice(Fragment.fromArray(paragraphs), 1, 1));
  }
  tr.doc.check();
  return tr.doc.toJSON() as RichText;
}

/** Insert inline nodes (text, citations, fields) at a text offset, without an editor. */
export function insertInline(json: unknown, offset: number, inline: RichNode[]): RichText | null {
  const doc = parseRichText(json);
  const range = resolveRange(doc, offset, offset);
  if (!range) return null;
  const tr = new Transform(doc).insert(range.from, Fragment.fromArray(inline.map((n) => richTextSchema.nodeFromJSON(n))));
  tr.doc.check();
  return tr.doc.toJSON() as RichText;
}

/** Marks of the first replaced character (or the caret's marks for an insertion). */
function marksAt(doc: PMNode, pos: number, nonEmpty: boolean): readonly PMMark[] {
  const first = nonEmpty ? doc.nodeAt(pos) : null;
  const marks = first?.isText ? first.marks : doc.resolve(pos).marks();
  return marks.filter((m) => m.type.name !== 'link');
}

/** Apply or remove a mark over an exact range (formatting without an editor). */
export function toggleMarkRange(json: unknown, start: number, end: number, quote: string, mark: RichMark, on: boolean): RichText | null {
  const doc = parseRichText(json);
  if (flatten(doc).text.slice(start, end) !== quote) return null;
  const range = resolveRange(doc, start, end);
  const type = richTextSchema.marks[mark.type];
  if (!range || !type) return null;
  const tr = new Transform(doc);
  if (on) tr.addMark(range.from, range.to, type.create(mark.attrs));
  else tr.removeMark(range.from, range.to, type);
  return tr.doc.toJSON() as RichText;
}

/* ---------------------------------------------------------- static HTML */

const escapeMap: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => escapeMap[c]!);

export type HtmlContext = {
  field?: (name: FieldName) => string;
  /** Keep authoring markup (data attributes) so the HTML compiles back losslessly. */
  authoring?: boolean;
};

function markOpen(mark: RichMark, ctx: HtmlContext): [string, string] {
  const a = mark.attrs ?? {};
  switch (mark.type) {
    case 'bold': return ['<strong>', '</strong>'];
    case 'italic': return ['<em>', '</em>'];
    case 'underline': return ['<u>', '</u>'];
    case 'strike': return ['<s>', '</s>'];
    case 'subscript': return ['<sub>', '</sub>'];
    case 'superscript': return ['<sup>', '</sup>'];
    case 'link': {
      const href = String(a.href ?? '');
      return /^(https?:|mailto:)/.test(href) ? [`<a href="${escapeHtml(href)}">`, '</a>'] : ['', ''];
    }
    case 'highlight': {
      const color = String(a.color ?? '$highlight');
      return colorPattern.test(color) ? [`<mark style="background:${cssColor(color)};color:inherit">`, '</mark>'] : ['', ''];
    }
    case 'textStyle': {
      const css = textStyleCss(a as Partial<TextStyleAttrs>);
      if (!css) return ['', ''];
      const data = ctx.authoring
        ? ['color', 'font', 'size', 'weight', 'tracking'].filter((k) => a[k] != null).map((k) => ` data-${k}="${escapeHtml(String(a[k]))}"`).join('')
        : '';
      return [`<span${data} style="${css}">`, '</span>'];
    }
    default: return ['', ''];
  }
}

function inlineHtml(node: RichNode, ctx: HtmlContext): string {
  if (node.type === 'text') {
    let html = escapeHtml(node.text ?? '');
    for (const mark of [...(node.marks ?? [])].reverse()) {
      const [open, close] = markOpen(mark, ctx);
      html = open + html + close;
    }
    return html;
  }
  if (node.type === 'hardBreak') return '<br>';
  if (node.type === 'field') {
    const name = String(node.attrs?.name ?? 'page') as FieldName;
    const value = ctx.field?.(name) ?? '';
    return `<span data-field="${escapeHtml(name)}">${escapeHtml(value)}</span>`;
  }
  if (node.type === 'citation') {
    const a = node.attrs ?? {};
    return `<cite class="df-citation" data-source-id="${escapeHtml(String(a.sourceId ?? ''))}" data-source-version="${escapeHtml(String(a.version ?? ''))}" data-quote="${escapeHtml(String(a.quote ?? ''))}" data-locator="${escapeHtml(String(a.locator ?? ''))}">${escapeHtml(String(a.label ?? 'Source'))}</cite>`;
  }
  return '';
}

function blockHtml(node: RichNode, ctx: HtmlContext): string {
  const inner = (node.content ?? []).map((c) => (c.type === 'text' || c.type === 'hardBreak' || c.type === 'field' || c.type === 'citation' ? inlineHtml(c, ctx) : blockHtml(c, ctx))).join('');
  switch (node.type) {
    case 'paragraph': return `<p>${inner || '<br>'}</p>`;
    case 'heading': return `<h${Number(node.attrs?.level ?? 2)}>${inner}</h${Number(node.attrs?.level ?? 2)}>`;
    case 'bulletList': return `<ul>${inner}</ul>`;
    case 'orderedList': return `<ol${Number(node.attrs?.start ?? 1) !== 1 ? ` start="${Number(node.attrs?.start)}"` : ''}>${inner}</ol>`;
    case 'listItem': return `<li>${inner}</li>`;
    case 'blockquote': return `<blockquote>${inner}</blockquote>`;
    default: return inner;
  }
}

export function richTextToHtml(json: RichText, ctx: HtmlContext = {}) {
  return (json.content ?? []).map((n) => blockHtml(n, ctx)).join('');
}

/** Word-level diff (LCS over words and spaces). Large inputs fall back to delete-all/insert-all. */
export function wordDiff(before: string, after: string) {
  const a = before.split(/(\s+)/), b = after.split(/(\s+)/);
  const n = a.length, m = b.length;
  if (n * m > 400_000) return [{ type: 'del' as const, text: before }, { type: 'ins' as const, text: after }];
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
  const out: Array<{ type: 'same' | 'del' | 'ins'; text: string }> = [];
  const push = (type: 'same' | 'del' | 'ins', text: string) => {
    const last = out[out.length - 1];
    if (last?.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) push('same', a[i++]!), j++;
    else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) push('del', a[i++]!);
    else push('ins', b[j++]!);
  }
  while (i < n) push('del', a[i++]!);
  while (j < m) push('ins', b[j++]!);
  return out;
}

/**
 * A suggested rewrite shown in place, like tracked changes: removed words struck through,
 * added words highlighted. Preview only — inline formatting inside the text is not kept.
 */
export function diffPreview(before: unknown, after: unknown): RichText | null {
  const a = plainText(before), b = plainText(after);
  if (a === b) return null;
  const del: RichMark[] = [{ type: 'strike' }, { type: 'textStyle', attrs: { color: '#a03d33' } }];
  const ins: RichMark[] = [{ type: 'highlight', attrs: { color: '#d3eedb' } }];
  const paragraphs: RichNode[][] = [[]];
  for (const part of wordDiff(a, b)) {
    part.text.split('\n').forEach((line, i) => {
      if (i > 0) paragraphs.push([]);
      if (line) paragraphs.at(-1)!.push({ type: 'text', text: line, ...(part.type === 'del' ? { marks: del } : part.type === 'ins' ? { marks: ins } : {}) });
    });
  }
  return { type: 'doc', content: paragraphs.map((content) => ({ type: 'paragraph', ...(content.length ? { content } : {}) })) };
}
