import { z } from 'zod';
import { colorPattern, fontKeyPattern, isRichText, type RichText } from '@da-editor/rich-text';
import { citeStyles, referenceSchema } from '@da-editor/citations';

export const ENGINE: string = 'dastudio.page';
export const ENGINE_VERSION = '0.1.0';
export const FORMAT_VERSION = 1;
/** The HTML authoring subset version understood by `compileHtml`. */
export const HTML_SUBSET = 'dastudio-html/1';

/* ---------------------------------------------------------------- values */

export const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
/**
 * Keys of `revs`: a node id, or one of the document-wide parts a transaction writes (`applyTransaction`): `$document`
 * (title), `$theme`, `$references` and `$notes:<page>`. Without these, accepting a rename made the file unreadable.
 */
export const revisionKeySchema = z.string().regex(/^(?:[A-Za-z0-9_-]{1,64}|\$(?:document|theme|references|notes:[A-Za-z0-9_-]{1,64}))$/);
/** `$token` (theme color) or `#rrggbb[aa]`. */
export const colorSchema = z.string().regex(colorPattern);
const px = z.number().min(-10_000).max(10_000);
const insetsSchema = z.tuple([px, px, px, px]);

/** Width/height: fill the parent, hug content, a fixed size in px, or a share of the parent ("62%"). */
export const percentSchema = z.string().regex(/^(100|\d{1,2}(\.\d{1,2})?)%$/);
export const sizeSchema = z.union([z.literal('fill'), z.literal('hug'), z.number().min(0).max(10_000), percentSchema]);
export type Size = z.infer<typeof sizeSchema>;

export const fillSchema = z.union([
  colorSchema,
  z.strictObject({
    type: z.literal('linear'),
    angle: z.number().min(-360).max(360),
    stops: z.array(z.tuple([colorSchema, z.number().min(0).max(100)])).min(2).max(8),
  }),
]);
export type Fill = z.infer<typeof fillSchema>;

export const borderSchema = z.strictObject({
  width: z.number().min(0).max(64),
  color: colorSchema,
  style: z.enum(['solid', 'dashed', 'dotted']).optional(),
  sides: z.array(z.enum(['top', 'right', 'bottom', 'left'])).min(1).max(4).optional(),
});

/** Absolute placement inside the parent frame (always used by children of `free` frames). */
export const pinSchema = z.strictObject({
  top: px.optional(),
  right: px.optional(),
  bottom: px.optional(),
  left: px.optional(),
  width: z.number().min(0).max(10_000).optional(),
  height: z.number().min(0).max(10_000).optional(),
});
export type Pin = z.infer<typeof pinSchema>;

export const boxSchema = z.strictObject({
  width: sizeSchema.optional(),
  height: sizeSchema.optional(),
  minWidth: z.number().min(0).max(10_000).optional(),
  minHeight: z.number().min(0).max(10_000).optional(),
  maxWidth: z.number().min(0).max(10_000).optional(),
  margin: insetsSchema.optional(),
  padding: insetsSchema.optional(),
  fill: fillSchema.optional(),
  radius: z.number().min(0).max(2000).optional(),
  border: borderSchema.optional(),
  opacity: z.number().min(0).max(1).optional(),
  shadow: z.enum(['sm', 'md', 'lg']).optional(),
  clip: z.boolean().optional(),
  pin: pinSchema.optional(),
  /** Grid placement: column span, or the full row. */
  span: z.union([z.number().int().min(1).max(24), z.literal('full')]).optional(),
  rowSpan: z.number().int().min(1).max(24).optional(),
  /** Cross-axis alignment override inside a stack. */
  alignSelf: z.enum(['start', 'center', 'end', 'stretch']).optional(),
  rotate: z.number().min(-360).max(360).optional(),
});
export type Box = z.infer<typeof boxSchema>;

/* ------------------------------------------------------------- typography */

export const textRoles = ['display', 'title', 'heading', 'subheading', 'lead', 'body', 'label', 'caption', 'stat', 'quote', 'small'] as const;
export type TextRole = (typeof textRoles)[number];

export const textStyleSchema = z.strictObject({
  font: z.string().regex(fontKeyPattern).optional(),
  size: z.number().min(4).max(400).optional(),
  weight: z.number().int().min(100).max(950).optional(),
  /** Ratio of font size, or 'normal' (the font's own metrics, as CSS). */
  lineHeight: z.union([z.number().min(0.6).max(4), z.literal('normal')]).optional(),
  /** Letter spacing in em. */
  tracking: z.number().min(-0.2).max(1).optional(),
  transform: z.enum(['none', 'uppercase', 'lowercase']).optional(),
  color: colorSchema.optional(),
  align: z.enum(['left', 'center', 'right', 'justify']).optional(),
  italic: z.boolean().optional(),
  /** Space between paragraphs inside the text box, px. */
  paragraphGap: z.number().min(0).max(200).optional(),
  /** Hanging indent (reference lists). */
  hanging: z.boolean().optional(),
});
export type TextStyle = z.infer<typeof textStyleSchema>;

/* ----------------------------------------------------------------- layout */

const alignItems = z.enum(['start', 'center', 'end', 'stretch', 'baseline']);
export const trackSchema = z.union([z.number().min(0).max(10_000), z.string().regex(/^(\d+(\.\d+)?fr|auto)$/)]);
export const layoutSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('stack'),
    direction: z.enum(['vertical', 'horizontal']),
    gap: z.number().min(0).max(2000),
    align: alignItems.optional(),
    justify: z.enum(['start', 'center', 'end', 'between']).optional(),
    wrap: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal('grid'),
    columns: z.array(trackSchema).min(1).max(24),
    rows: z.array(trackSchema).max(24).optional(),
    gap: z.number().min(0).max(2000),
    rowGap: z.number().min(0).max(2000).optional(),
    align: alignItems.optional(),
  }),
  z.strictObject({ type: z.literal('free') }),
]);
export type Layout = z.infer<typeof layoutSchema>;
export type Track = z.infer<typeof trackSchema>;

/* ------------------------------------------------------------------ nodes */

export const frameRoles = ['page', 'header', 'footer', 'section', 'card', 'group'] as const;
export type FrameRole = (typeof frameRoles)[number];

const nameSchema = z.string().trim().min(1).max(60).optional();

export const frameNodeSchema = z.strictObject({
  id: idSchema,
  type: z.literal('frame'),
  name: nameSchema,
  role: z.enum(frameRoles).optional(),
  layout: layoutSchema,
  style: boxSchema,
  children: z.array(idSchema).max(500),
  /** Locked nodes can't be moved or edited until unlocked (template structure, decorations). */
  locked: z.boolean().optional(),
});
export const textNodeSchema = z.strictObject({
  id: idSchema,
  type: z.literal('text'),
  name: nameSchema,
  role: z.enum(textRoles),
  style: boxSchema,
  text: textStyleSchema,
  content: z.custom<RichText>((value) => isRichText(value), 'Invalid rich text.'),
  /** Shown while the text is empty ("Add your interpretation…"). */
  placeholder: z.string().max(200).optional(),
  locked: z.boolean().optional(),
});
export const imageNodeSchema = z.strictObject({
  id: idSchema,
  type: z.literal('image'),
  name: nameSchema,
  style: boxSchema,
  src: z.string().max(5_000_000).regex(/^(data:image\/(png|jpeg|webp|gif);base64,|asset:|https:\/\/)/),
  alt: z.string().max(500),
  fit: z.enum(['cover', 'contain']),
  locked: z.boolean().optional(),
});
export const shapeNodeSchema = z.strictObject({
  id: idSchema,
  type: z.literal('shape'),
  name: nameSchema,
  shape: z.enum(['rect', 'ellipse', 'line']),
  style: boxSchema,
  locked: z.boolean().optional(),
});
/** Sanitized SVG artwork (icons, ornaments). Never contains text content. */
export const graphicNodeSchema = z.strictObject({
  id: idSchema,
  type: z.literal('graphic'),
  name: nameSchema,
  style: boxSchema,
  svg: z.string().max(200_000),
  /** Tint applied as `currentColor`, so icons follow the theme. */
  tint: colorSchema.optional(),
  locked: z.boolean().optional(),
});

export const pageNodeSchema = z.discriminatedUnion('type', [frameNodeSchema, textNodeSchema, imageNodeSchema, shapeNodeSchema, graphicNodeSchema]);
export type FrameNode = z.infer<typeof frameNodeSchema>;
export type TextNode = z.infer<typeof textNodeSchema>;
export type ImageNode = z.infer<typeof imageNodeSchema>;
export type ShapeNode = z.infer<typeof shapeNodeSchema>;
export type GraphicNode = z.infer<typeof graphicNodeSchema>;
export type PageNode = z.infer<typeof pageNodeSchema>;
export type NodeType = PageNode['type'];

/* ------------------------------------------------------------------ theme */

export const themeSchema = z.strictObject({
  name: z.string().min(1).max(60),
  /** Named colors; referenced as `$name`. */
  colors: z.record(z.string().regex(/^[a-z][a-z0-9-]{0,31}$/), z.string().regex(/^#[0-9a-f]{6}([0-9a-f]{2})?$/)),
  /** Font keys → CSS font stacks. */
  fonts: z.record(z.string().regex(fontKeyPattern), z.string().min(1).max(200)),
  /** Default typography per text role. */
  text: z.partialRecord(z.enum(textRoles), textStyleSchema),
});
export type Theme = z.infer<typeof themeSchema>;

/* --------------------------------------------------------------- document */

export const docModes = ['report', 'slides'] as const;
export type DocMode = (typeof docModes)[number];

export const pageDocSchema = z.strictObject({
  format: z.literal(ENGINE),
  version: z.literal(FORMAT_VERSION),
  id: z.string().min(1).max(128),
  title: z.string().max(200),
  mode: z.enum(docModes),
  size: z.strictObject({ width: z.number().min(100).max(5000), height: z.number().min(100).max(5000) }),
  theme: themeSchema,
  pages: z.array(idSchema).min(1).max(500),
  nodes: z.record(idSchema, pageNodeSchema),
  /** Revision at which each node last changed (used for stale detection). */
  revs: z.record(revisionKeySchema, z.number().int().min(0)),
  revision: z.number().int().min(0),
  /** References used by this document (bibliographic records; evidence stays with the course source). */
  refs: z.record(idSchema, referenceSchema).optional(),
  citeStyle: z.enum(citeStyles).optional(),
  /** Speaker notes per slide (slides mode). */
  notes: z.record(idSchema, z.string().max(20_000)).optional(),
  context: z.strictObject({ excludedTargets: z.array(z.string()) }).optional(),
});
export type PageDoc = z.infer<typeof pageDocSchema>;

export const PAGE_SIZES = {
  letter: { width: 816, height: 1056 },
  'letter-landscape': { width: 1056, height: 816 },
  a4: { width: 794, height: 1123 },
  'a4-landscape': { width: 1123, height: 794 },
  'slide-16x9': { width: 1280, height: 720 },
} as const;
export type PageSizeName = keyof typeof PAGE_SIZES;

/** Fonts bundled with the renderer; anything else is flagged for export fidelity. */
export const BUNDLED_FONT_FAMILIES = ['Inter Variable', 'Inter', 'Source Serif 4', 'Georgia', 'Arial', 'Helvetica', 'system-ui', 'sans-serif', 'serif', 'monospace', 'ui-monospace'];

/** Legacy reader: accept dafellow-page-html/1 when reading saved capabilities. */
export function readHtmlSubset(id: string): string {
  if (id === 'dafellow-page-html/1') return HTML_SUBSET;
  if (id !== HTML_SUBSET) throw new Error('Unsupported HTML subset');
  return id;
}
