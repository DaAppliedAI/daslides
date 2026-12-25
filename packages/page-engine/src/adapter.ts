import { z } from 'zod';
import { CONTRACT_VERSION, type Anchor, type Capabilities, type EngineAdapter } from '@da-editor/contract';
import { fontKeyPattern, quoteAt } from '@da-editor/rich-text';
import { ENGINE, ENGINE_VERSION, HTML_SUBSET, boxSchema, colorSchema, frameNodeSchema, idSchema, layoutSchema, pageDocSchema, shapeNodeSchema, textNodeSchema, textStyleSchema, type PageDoc } from './model';
import { applyTransaction, pageOpSchema, structureDiagnostics, type PageOp } from './ops';
import { outline, read } from './read';

// Publish the exact authoring subset agents can build with. Structure and design are discoverable too (owner, 4 Nov: an
// agent asked to match a designed reflection could only change words and the theme, so it saved a blank document):
// insert adds frames, text and shapes; update restyles a node; setText writes a whole text node. Their rich text is the
// authoring subset below (paragraphs, headings, lists, marks); images and SVG art stay out until they have an upload
// path. Every proposal still passes the engine's own validators and the owner's review.
const authoringOps=new Set(['replaceText','formatText','theme','meta','refs','notes','move','remove']);
const markSpec=z.strictObject({
  type:z.enum(['bold','italic','underline','strike','highlight','textStyle']),
  /** textStyle only: part of a line in its own color, font, size or weight (a title's second, italic serif line). */
  attrs:z.strictObject({color:colorSchema.optional(),font:z.string().regex(fontKeyPattern).optional(),size:z.number().min(4).max(400).optional(),weight:z.number().int().min(100).max(950).optional()}).optional(),
});
const inlineSpec=z.union([
  z.strictObject({type:z.literal('text'),text:z.string().min(1).max(20_000),marks:z.array(markSpec).max(6).optional()}),
  z.strictObject({type:z.literal('hardBreak')}),
]);
const paragraphSpec=z.strictObject({type:z.literal('paragraph'),content:z.array(inlineSpec).max(400).optional()});
const headingSpec=z.strictObject({type:z.literal('heading'),attrs:z.strictObject({level:z.number().int().min(1).max(4)}),content:z.array(inlineSpec).max(400).optional()});
const listSpec=z.strictObject({type:z.enum(['bulletList','orderedList']),content:z.array(z.strictObject({type:z.literal('listItem'),content:z.array(paragraphSpec).min(1).max(20)})).min(1).max(200)});
/** A text node's words: a doc of paragraphs, headings and lists. An empty paragraph keeps a field open for the student. */
export const authoringRichTextSchema=z.strictObject({type:z.literal('doc'),content:z.array(z.union([paragraphSpec,headingSpec,listSpec])).min(1).max(400)});
const authoringNodeSchema=z.discriminatedUnion('type',[frameNodeSchema,textNodeSchema.extend({content:authoringRichTextSchema}),shapeNodeSchema]);
const structureOps=[
  /** nodes[0] is the new subtree's root; every other node is a descendant listed in some frame's children. */
  z.strictObject({op:z.literal('insert'),parent:z.string(),index:z.number().int().min(0),nodes:z.array(authoringNodeSchema).min(1).max(300)}),
  /** style and text merge key by key; layout replaces (or merges when its type is unchanged). */
  z.strictObject({op:z.literal('update'),id:idSchema,set:z.strictObject({style:boxSchema.optional(),text:textStyleSchema.optional(),layout:layoutSchema.optional(),name:z.string().trim().min(1).max(60).optional(),placeholder:z.string().max(200).optional()})}),
  z.strictObject({op:z.literal('setText'),id:idSchema,content:authoringRichTextSchema}),
] as const;
const [first,...rest]=pageOpSchema.options.filter(schema=>authoringOps.has(schema.shape.op.value));
export const pageAuthoringOperationSchema=z.toJSONSchema(z.discriminatedUnion('op',[...structureOps,first,...rest]),{io:'input',reused:'ref',unrepresentable:'any'});
pageAuthoringOperationSchema.description='One page authoring operation for a transaction ops entry. Start with outline and read the nodes you change. Put every read node revision in transaction.expect and retain documentId/baseRevision. Never guess IDs or overwrite newer revisions. '
  +'Words: replaceText uses the raw UTF-16 start/end and exact quote (textCoordinates: node_utf16); setText writes a whole text node as rich text. '
  +'Structure and design: insert adds frames, text and shapes under a frame (parent = a frame id from outline, index = its place among the children; new unique ids; nodes[0] is the subtree root and each frame lists its children ids). A frame has layout (stack vertical/horizontal with gap, grid, or free) and style (fill, padding [top,right,bottom,left], radius, border, width/height). A text node has role (title, lead, label, heading, body…), text style (font key, size, weight, color, italic, align) and content. update restyles an existing node: style/text merge key by key, so {style:{fill:"#1f3b2d"}} colours a frame. Colours are $theme tokens or #rrggbb; fonts are theme font keys (serif, sans, or one added with theme). '
  +'To match a reference design, rebuild it as frames and text nodes on the page (a banner = a filled frame holding title and label text) and keep every title, label and answer area as editable text; an area for the student is a text node with an empty paragraph and a placeholder. Never flatten text into a picture. '
  +'theme changes the palette, fonts and default text per role; meta changes the title or page size; refs keeps exact source identities; notes changes slide notes. All proposals pass engine validation and owner review.';

const capabilities: Capabilities = {
  engine: ENGINE,
  engineVersion: ENGINE_VERSION,
  contractVersion: CONTRACT_VERSION,
  mutationFootprintVersion: 1,
  operationSchema: pageAuthoringOperationSchema,
  ops: pageOpSchema.options.map((o) => o.shape.op.value),
  reads: ['json', 'html', 'text'],
  anchors: ['text', 'objects'],
  htmlSubset: HTML_SUBSET,
};

export function parsePageDoc(json: unknown): PageDoc {
  // Legacy reader: accept dafellow.page files; all parsed documents use the current id.
  if (json && typeof json === 'object' && 'format' in json && json.format === 'dafellow.page') { const { courseContext: _legacyContext, ...document } = json as Record<string, unknown>; json = { ...document, format: ENGINE }; }

  const doc = pageDocSchema.parse(json);
  const problems = structureDiagnostics(doc);
  if (problems.length) throw new Error(problems.map((p) => p.message).join(' '));
  return doc;
}

/** The headless half of designed DaDocs / DaSlides, as the host sees it. */
export const pageEngine: EngineAdapter<PageDoc, PageOp> = {
  engine: ENGINE,
  engineVersion: ENGINE_VERSION,
  capabilities: () => ({...capabilities,operationSchema:structuredClone(pageAuthoringOperationSchema)}),
  parse: parsePageDoc,
  serialize: (doc) => {
    const { courseContext: _privateContext, ...document } = doc as PageDoc & { courseContext?: unknown };
    return parsePageDoc({ ...document, format: ENGINE });
  },
  documentId: (doc) => doc.id,
  revision: (doc) => doc.revision,
  nodeRevision: (doc, id) => doc.revs[id],
  outline,
  read,
  validate(doc, tx) {
    const result = applyTransaction(doc, tx);
    return result.ok ? { ok: true, diagnostics: result.warnings } : { ok: false, diagnostics: result.diagnostics };
  },
  apply: applyTransaction,
  resolveAnchor(doc: PageDoc, anchor: Anchor): Anchor | null {
    if (anchor.documentId !== doc.id) return null;
    const target = anchor.target;
    if (target.kind === 'objects') return target.nodeIds.every((id) => doc.nodes[id]) ? { ...anchor, revision: doc.revision } : null;
    if (target.kind === 'text') {
      const node = doc.nodes[target.nodeId];
      if (node?.type !== 'text') return null;
      return quoteAt(node.content, target.start, target.end) === target.quote ? { ...anchor, revision: doc.revision } : null;
    }
    return null;
  },
};
