import { bibliography, bibliographyHeading, inText, type CiteStyle, type Reference, type Run } from '@da-editor/citations';
import { buildPacket, checkBrief, estimateTokens, skills, type Coverage, type DocumentFacts, type Packet, type Part, type PartKind, type Requirement, type Section, type Tier } from '@da-editor/contract/context';
import { plainText, wordCount, type RichNode, type RichText } from '@da-editor/rich-text';
import type { FrameNode, PageDoc, PageNode, TextNode } from './model';
import type { PageOp } from './ops';
import { outline } from './read';
import { ancestors, walk } from './tree';

const headingRoles = new Set(['display', 'title', 'heading', 'subheading']);
export const REFERENCE_LIST = 'Reference list';

/** Text nodes in reading order (pages, then tree order), skipping header/footer chrome. */
export function readingOrder(doc: PageDoc): TextNode[] {
  const out: TextNode[] = [];
  walk(doc, (node) => {
    if (node.type === 'frame' && (node.role === 'header' || node.role === 'footer')) return false;
    if (node.type === 'text') out.push(node);
    return undefined;
  });
  return out;
}

/** Split the document into heading-led sections for coverage checks and agent context. */
export function sections(doc: PageDoc): Section[] {
  const out: Section[] = [];
  let current: Section = { id: 'intro', heading: '', text: '', nodeIds: [], words: 0 };
  let parent = '';
  for (const node of readingOrder(doc)) {
    const text = plainText(node.content).trim();
    if (!text) continue;
    if (headingRoles.has(node.role) && text.length < 160) {
      if (current.text || current.heading) out.push(current);
      const heading = text.replace(/\n/g, ' ');
      // Display and title headings frame the sections that follow them.
      if (node.role === 'display' || node.role === 'title') parent = heading;
      current = { id: node.id, heading, text: '', nodeIds: [node.id], words: 0, ...(parent && parent !== heading ? { parent } : {}) };
      continue;
    }
    current.text += (current.text ? '\n' : '') + text;
    current.nodeIds.push(node.id);
    current.words += wordCount(node.content);
  }
  if (current.text || current.heading) out.push(current);
  return out;
}

type Cite = { nodeId: string; sourceId: string; locator: string; quote: string };

function citesIn(content: RichNode, nodeId: string, out: Cite[]) {
  if (content.type === 'citation') {
    const a = content.attrs ?? {};
    out.push({ nodeId, sourceId: String(a.sourceId ?? ''), locator: String(a.locator ?? ''), quote: String(a.quote ?? '') });
  }
  for (const child of content.content ?? []) citesIn(child, nodeId, out);
}

export function citations(doc: PageDoc): Cite[] {
  const out: Cite[] = [];
  for (const node of Object.values(doc.nodes)) if (node.type === 'text') citesIn(node.content, node.id, out);
  return out;
}

export function referenceListNode(doc: PageDoc): FrameNode | undefined {
  return Object.values(doc.nodes).find((n): n is FrameNode => n.type === 'frame' && n.name === REFERENCE_LIST);
}

export function facts(doc: PageDoc): DocumentFacts {
  const order = readingOrder(doc);
  const loose = order.reduce((n, t) => n + (plainText(t.content).match(/\[\d+\]|\([A-Z][A-Za-z.&\s]+,\s*(?:\d{4}|n\.d\.)\)/g)?.length ?? 0), 0);
  return {
    pages: doc.pages.length,
    words: order.reduce((n, t) => n + wordCount(t.content), 0),
    citations: citations(doc).length,
    looseCitations: loose,
    hasReferenceList: !!referenceListNode(doc),
    citeStyle: doc.citeStyle ?? 'apa',
  };
}

export function briefCoverage(doc: PageDoc, requirements: Requirement[]): Coverage[] {
  const excluded = new Set(doc.context?.excludedTargets ?? []);
  if (!excluded.size) return checkBrief(requirements, sections(doc), facts(doc));
  const work = { ...doc, nodes: Object.fromEntries(Object.entries(doc.nodes).map(([id, n]) => [id, n.type === 'text' && excluded.has(id) ? { ...n, content: { type: 'doc' as const, content: [{ type: 'paragraph' as const }] } } : n])) };
  const authoredPages = work.pages.filter(page => readingOrder({ ...work, pages: [page] }).some(n => plainText(n.content).trim())).length;
  return checkBrief(requirements, sections(work), { ...facts(work), pages: authoredPages });
}

/* ------------------------------------------------------------- citations */

export type CitationIssue = { code: 'missing-ref' | 'unused-ref' | 'no-list' | 'stale-list' | 'quote-without-locator' | 'typed-marker'; message: string; nodeId?: string; refId?: string };

const runsToRich = (entries: Run[][]): RichText => ({
  type: 'doc',
  content: entries.length
    ? entries.map((runs) => ({ type: 'paragraph', content: runs.filter((r) => r.text).map((r) => (r.italic ? { type: 'text', text: r.text, marks: [{ type: 'italic' }] } : { type: 'text', text: r.text })) }))
    : [{ type: 'paragraph', content: [{ type: 'text', text: 'Cite a source and it will be listed here.' }] }],
});

function usedRefs(doc: PageDoc): Reference[] {
  const ids = new Set(citations(doc).map((c) => c.sourceId));
  return Object.values(doc.refs ?? {}).filter((r) => ids.has(r.id));
}

export function referenceListContent(doc: PageDoc, style: CiteStyle = doc.citeStyle ?? 'apa'): RichText {
  return runsToRich(bibliography(usedRefs(doc), style));
}

/** Operations that create or refresh the reference list at the end of the last page. */
export function referenceListOps(doc: PageDoc, makeId: (k: string) => string): { ops: PageOp[]; focus: string } {
  const style = doc.citeStyle ?? 'apa';
  const existing = referenceListNode(doc);
  const content = referenceListContent(doc, style);
  if (existing) {
    const [headingId, entriesId] = existing.children;
    const ops: PageOp[] = [];
    const heading = headingId ? doc.nodes[headingId] : undefined;
    if (heading?.type === 'text' && plainText(heading.content) !== bibliographyHeading[style])
      ops.push({ op: 'setText', id: heading.id, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: bibliographyHeading[style] }] }] } });
    const entries = entriesId ? doc.nodes[entriesId] : undefined;
    if (entries?.type === 'text' && JSON.stringify(entries.content) !== JSON.stringify(content)) ops.push({ op: 'setText', id: entries.id, content });
    return { ops, focus: existing.id };
  }
  const lastPage = doc.pages[doc.pages.length - 1]!;
  const page = doc.nodes[lastPage] as FrameNode;
  const footerAt = page.children.findIndex((c) => (doc.nodes[c] as FrameNode | undefined)?.role === 'footer' && !doc.nodes[c]!.style.pin);
  const frameId = makeId('f'), headingId = makeId('t'), entriesId = makeId('t');
  const nodes: PageNode[] = [
    { id: frameId, type: 'frame', name: REFERENCE_LIST, role: 'section', layout: { type: 'stack', direction: 'vertical', gap: 8 }, style: { margin: [18, 0, 0, 0] }, children: [headingId, entriesId] },
    { id: headingId, type: 'text', role: 'heading', style: {}, text: {}, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: bibliographyHeading[style] }] }] } },
    { id: entriesId, type: 'text', name: 'Reference entries', role: 'body', style: {}, text: { hanging: true, paragraphGap: 6 }, content },
  ];
  return { ops: [{ op: 'insert', parent: lastPage, index: footerAt >= 0 ? footerAt : page.children.length, nodes }], focus: frameId };
}

function relabel(content: RichNode, refs: Record<string, Reference>, style: CiteStyle): RichNode {
  if (content.type === 'citation') {
    const a = content.attrs ?? {};
    return { ...content, attrs: { ...a, label: inText(refs[String(a.sourceId)], style, String(a.locator ?? '')) } };
  }
  return content.content ? { ...content, content: content.content.map((c) => relabel(c, refs, style)) } : content;
}

/** Switch citation style: in-text labels, heading and list are all regenerated, in one undoable step. */
export function citeStyleOps(doc: PageDoc, style: CiteStyle): PageOp[] {
  const ops: PageOp[] = [{ op: 'meta', citeStyle: style }];
  const refs = doc.refs ?? {};
  for (const node of Object.values(doc.nodes)) {
    if (node.type !== 'text' || !JSON.stringify(node.content).includes('"citation"')) continue;
    const next = relabel(node.content, refs, style) as RichText;
    if (JSON.stringify(next) !== JSON.stringify(node.content)) ops.push({ op: 'setText', id: node.id, content: next });
  }
  return ops;
}

export function checkCitations(doc: PageDoc): CitationIssue[] {
  const out: CitationIssue[] = [];
  const refs = doc.refs ?? {};
  const cites = citations(doc);
  const used = new Set(cites.map((c) => c.sourceId));
  const list = referenceListNode(doc);
  for (const t of readingOrder(doc)) {
    if (list && ancestors(doc, t.id).includes(list.id)) continue;
    const marker = plainText(t.content).match(/\[\d+(?:\s*[,–-]\s*\d+)*\]/);
    if (marker) out.push({ code: 'typed-marker', nodeId: t.id, message: `“${marker[0]}” is typed, so it isn’t linked to a source and won’t appear in the reference list. Cite the source instead.` });
  }
  for (const c of cites) {
    if (!refs[c.sourceId]) out.push({ code: 'missing-ref', nodeId: c.nodeId, message: 'A citation points to a source that is no longer in this document’s references.' });
    else if (c.quote && !c.locator) out.push({ code: 'quote-without-locator', nodeId: c.nodeId, refId: c.sourceId, message: 'A quoted citation has no page or slide number.' });
  }
  for (const r of Object.values(refs)) if (!used.has(r.id)) out.push({ code: 'unused-ref', refId: r.id, message: `“${r.title}” is saved but not cited.` });
  if (cites.length && !list) out.push({ code: 'no-list', message: 'There are citations but no reference list.' });
  if (list) {
    const entries = list.children[1] ? doc.nodes[list.children[1]] : undefined;
    if (entries?.type === 'text' && JSON.stringify(entries.content) !== JSON.stringify(referenceListContent(doc))) out.push({ code: 'stale-list', nodeId: list.id, message: 'The reference list is out of date.' });
  }
  return out;
}

/* ---------------------------------------------------------- context packets */

export type ContextInput = {
  tier: Tier;
  instruction: string;
  /** The exact selection, when there is one. */
  selection?: { nodeId: string; quote: string; before: string; after: string } | undefined;
  brief?: { title: string; summary: string; requirements: Requirement[]; sources: Array<{ id: string; title: string; kind: string }> } | null | undefined;
  decisions?: string[] | undefined;
  /** Parts the student removed from the composer; they are not sent. */
  exclude?: PartKind[] | undefined;
  /** The host's budget for this request; it overrides the default tier budget. */
  budget?: number | undefined;
};

/**
 * What the model sees for this request. Stable parts (skill, brief) come first so they cache;
 * the selection and its surroundings are required; everything else is trimmed to the tier budget.
 */
export function contextPacket(doc: PageDoc, input: ContextInput): Packet {
  const parts: Part[] = [{ kind: 'skill', label: 'How to work', content: skills[input.tier], required: true, priority: 0, stable: true }];
  if (input.brief) {
    const reqs = input.brief.requirements.map((r, i) => `${i + 1}. ${r.text}`).join('\n');
    parts.push({ kind: 'brief', label: `Brief · ${input.brief.title}`, content: input.tier === 'quick' ? input.brief.summary : `${input.brief.summary}\n${reqs}`, priority: 2, stable: true });
    if (input.tier !== 'quick') parts.push({ kind: 'sources', label: 'Course sources (ids, fetch to read)', content: input.brief.sources.map((s) => `${s.id} · ${s.kind} · ${s.title}`).join('\n'), priority: 5, stable: true });
  }
  if (input.decisions?.length) parts.push({ kind: 'decisions', label: 'Decisions so far', content: input.decisions.join('\n'), priority: 3, stable: true });
  if (input.selection) {
    const node = doc.nodes[input.selection.nodeId];
    const where = node ? ancestors(doc, node.id).map((a) => doc.nodes[a]?.name).filter(Boolean).reverse().join(' › ') : '';
    parts.push({
      kind: 'selection', label: `Selection · ${input.selection.nodeId}${where ? ` in ${where}` : ''}`, required: true, priority: 1,
      content: `${input.selection.before ? `…${input.selection.before.slice(-(input.tier === 'quick' ? 300 : 900))}` : ''}[[${input.selection.quote}]]${input.selection.after ? `${input.selection.after.slice(0, input.tier === 'quick' ? 300 : 900)}…` : ''}`,
    });
  }
  if (input.tier !== 'quick') {
    parts.push({ kind: 'outline', label: `Document outline · rev ${doc.revision}`, content: outline(doc, { depth: 4, maxItems: 260 }).text, priority: 4 });
    const refs = Object.values(doc.refs ?? {});
    if (refs.length) parts.push({ kind: 'references', label: 'References in this document', content: refs.map((r) => `${r.id} · ${r.title}`).join('\n'), priority: 6 });
    if (input.brief) {
      const coverage = briefCoverage(doc, input.brief.requirements);
      parts.push({ kind: 'coverage', label: 'Brief coverage (measured, not model)', content: coverage.map((c, i) => `${i + 1}. ${c.status} — ${c.note}`).join('\n'), priority: 3 });
    }
  }
  return buildPacket(input.tier, input.exclude?.length ? parts.filter((p) => !input.exclude!.includes(p.kind)) : parts, input.budget);
}

export { estimateTokens };

/* ------------------------------------------------------------ the reviewer */

export type ReviewComment = { n: number; kind: 'brief' | 'citations' | 'model'; text: string; nodeId?: string; requirement?: number };

const joinWords = (w: string[]) => (w.length < 2 ? w.join('') : `${w.slice(0, -1).join(', ')} or ${w.at(-1)}`);

/**
 * "Read it like a marker", without a model: numbered comments from the brief coverage and the
 * citation checks, anchored where a marker would write them and numbered in reading order.
 * The host model adds judgment comments (argument, clarity) on top; it never edits.
 */
export function reviewComments(doc: PageDoc, requirements: Requirement[]): ReviewComment[] {
  const coverage = briefCoverage(doc, requirements);
  const order = new Map(readingOrder(doc).map((t, i) => [t.id, i]));
  const anchor = (id: string | undefined): string | undefined => {
    if (!id || order.has(id)) return id;
    let found: string | undefined;
    walk(doc, (node) => {
      if (found) return false;
      if (node.type === 'text' && order.has(node.id) && ancestors(doc, node.id).includes(id)) found = node.id;
      return undefined;
    });
    return found;
  };
  const raw: Array<Omit<ReviewComment, 'n'>> = [];
  requirements.forEach((req, i) => {
    const c = coverage[i];
    if (!c || c.status === 'met' || c.status === 'unknown') return;
    const at = anchor(c.evidence?.nodeId);
    if (c.status === 'missing' && !at) raw.push({ kind: 'brief', requirement: i + 1, text: `Not covered yet: “${req.text}”` });
    else if (c.missing?.length && at) raw.push({ kind: 'brief', requirement: i + 1, nodeId: at, text: `The brief asks: “${req.text}” This section doesn’t mention ${joinWords(c.missing)} yet.` });
    else raw.push({ kind: 'brief', requirement: i + 1, ...(at ? { nodeId: at } : {}), text: `${c.note}.` });
  });
  for (const issue of checkCitations(doc)) {
    if (issue.code === 'unused-ref') continue;
    const at = anchor(issue.nodeId);
    raw.push({ kind: 'citations', ...(at ? { nodeId: at } : {}), text: issue.message });
  }
  const pos = (c: Omit<ReviewComment, 'n'>) => (c.nodeId ? order.get(c.nodeId) ?? Infinity : Infinity);
  return raw.map((c, i) => ({ c, i })).sort((a, b) => pos(a.c) - pos(b.c) || a.i - b.i).map(({ c }, i) => ({ n: i + 1, ...c }));
}
