import { getSchema, Mark, Node, mergeAttributes, type AnyExtension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';

/**
 * Colors are theme tokens (`$accent`) or hex. Fonts are theme font keys (`serif`).
 * Both resolve to CSS variables so a theme swap restyles every span.
 */
export const colorPattern = /^(\$[a-z][a-z0-9-]{0,31}|#[0-9a-f]{6}([0-9a-f]{2})?)$/;
export const fontKeyPattern = /^[a-z][a-z0-9-]{0,31}$/;

export function cssColor(value: string) {
  return value.startsWith('$') ? `var(--c-${value.slice(1)})` : value;
}
export function cssFont(key: string) {
  return `var(--f-${key})`;
}

export type TextStyleAttrs = { color: string | null; font: string | null; size: number | null; weight: number | null; tracking: number | null };

export function textStyleCss(attrs: Partial<TextStyleAttrs>) {
  let css = '';
  if (attrs.color && colorPattern.test(attrs.color)) css += `color:${cssColor(attrs.color)};`;
  if (attrs.font && fontKeyPattern.test(attrs.font)) css += `font-family:${cssFont(attrs.font)};`;
  if (attrs.size && attrs.size >= 4 && attrs.size <= 400) css += `font-size:${attrs.size}px;`;
  if (attrs.weight && attrs.weight >= 100 && attrs.weight <= 950) css += `font-weight:${attrs.weight};`;
  if (typeof attrs.tracking === 'number' && attrs.tracking >= -0.2 && attrs.tracking <= 1) css += `letter-spacing:${attrs.tracking}em;`;
  return css;
}

const TextStyle = Mark.create({
  name: 'textStyle',
  addAttributes: () => ({
    color: { default: null, parseHTML: (el) => el.getAttribute('data-color') },
    font: { default: null, parseHTML: (el) => el.getAttribute('data-font') },
    size: { default: null, parseHTML: (el) => Number(el.getAttribute('data-size')) || null },
    weight: { default: null, parseHTML: (el) => Number(el.getAttribute('data-weight')) || null },
    tracking: { default: null, parseHTML: (el) => (el.hasAttribute('data-tracking') ? Number(el.getAttribute('data-tracking')) : null) },
  }),
  parseHTML: () => [{ tag: 'span[data-text-style]' }],
  renderHTML: ({ HTMLAttributes }) => [
    'span',
    {
      'data-text-style': '',
      ...(HTMLAttributes.color ? { 'data-color': HTMLAttributes.color } : {}),
      ...(HTMLAttributes.font ? { 'data-font': HTMLAttributes.font } : {}),
      ...(HTMLAttributes.size ? { 'data-size': HTMLAttributes.size } : {}),
      ...(HTMLAttributes.weight ? { 'data-weight': HTMLAttributes.weight } : {}),
      ...(HTMLAttributes.tracking != null ? { 'data-tracking': HTMLAttributes.tracking } : {}),
      style: textStyleCss(HTMLAttributes as TextStyleAttrs),
    },
    0,
  ],
});

const Highlight = Mark.create({
  name: 'highlight',
  addAttributes: () => ({ color: { default: '$highlight', parseHTML: (el) => el.getAttribute('data-color') } }),
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: ({ HTMLAttributes }) => [
    'mark',
    { 'data-color': HTMLAttributes.color, style: `background:${cssColor(String(HTMLAttributes.color))};color:inherit;` },
    0,
  ],
});

const Subscript = Mark.create({
  name: 'subscript',
  excludes: 'superscript',
  parseHTML: () => [{ tag: 'sub' }],
  renderHTML: () => ['sub', 0],
});
const Superscript = Mark.create({
  name: 'superscript',
  excludes: 'subscript',
  parseHTML: () => [{ tag: 'sup' }],
  renderHTML: () => ['sup', 0],
});

/** A source citation (bibliographic identity + exact evidence lives in the reference service). */
const Citation = Node.create({
  name: 'citation',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({
    sourceId: { default: '' },
    version: { default: '' },
    quote: { default: '' },
    locator: { default: '' },
    label: { default: 'Source' },
  }),
  parseHTML: () => [{ tag: 'cite[data-source-id]', getAttrs: (el) => ({
    sourceId: el.getAttribute('data-source-id') ?? '',
    version: el.getAttribute('data-source-version') ?? '',
    quote: el.getAttribute('data-quote') ?? '',
    locator: el.getAttribute('data-locator') ?? '',
    label: el.textContent || 'Source',
  }) }],
  renderHTML: ({ HTMLAttributes }) => [
    'cite',
    mergeAttributes({
      'data-source-id': HTMLAttributes.sourceId,
      'data-source-version': HTMLAttributes.version,
      'data-quote': HTMLAttributes.quote,
      'data-locator': HTMLAttributes.locator,
      class: 'df-citation',
    }),
    String(HTMLAttributes.label),
  ],
});

/** Values filled in at render time: page numbers, document title. */
export const fieldNames = ['page', 'pages', 'title'] as const;
export type FieldName = (typeof fieldNames)[number];
const Field = Node.create({
  name: 'field',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ name: { default: 'page' } }),
  parseHTML: () => [{ tag: 'span[data-field]', getAttrs: (el) => ({ name: el.getAttribute('data-field') }) }],
  renderHTML: ({ HTMLAttributes }) => ['span', { 'data-field': HTMLAttributes.name, class: 'df-field' }, `{${HTMLAttributes.name}}`],
});

/**
 * One extension list for both the headless schema and the live editor.
 * `editor: true` adds editing-only behavior (history) that never affects stored JSON.
 */
export function richTextExtensions(options: { editor?: boolean } = {}): AnyExtension[] {
  return [
    StarterKit.configure({
      code: false,
      codeBlock: false,
      horizontalRule: false,
      trailingNode: false,
      heading: { levels: [1, 2, 3, 4] },
      link: { openOnClick: false, autolink: true, protocols: ['http', 'https', 'mailto'] },
      ...(options.editor ? {} : { undoRedo: false, dropcursor: false, gapcursor: false } as const),
    }),
    TextStyle,
    Highlight,
    Subscript,
    Superscript,
    Citation,
    Field,
  ];
}

export const richTextSchema = getSchema(richTextExtensions());
