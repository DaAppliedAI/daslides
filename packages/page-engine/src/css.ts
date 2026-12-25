import { cssColor, cssFont } from '@da-editor/rich-text';
import type { Box, Fill, Layout, PageDoc, PageNode, TextNode, TextStyle, Theme, Track } from './model';

/** Kebab-case CSS declarations. One mapping feeds the editor, export, print and agent HTML. */
export type Css = Record<string, string>;

const pxv = (n: number) => `${Math.round(n * 100) / 100}px`;
const insets = (v: readonly [number, number, number, number]) => v.map(pxv).join(' ');

export function fillCss(fill: Fill): string {
  if (typeof fill === 'string') return cssColor(fill);
  return `linear-gradient(${fill.angle}deg, ${fill.stops.map(([c, p]) => `${cssColor(c)} ${p}%`).join(', ')})`;
}

const flexAlign = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch', baseline: 'baseline' } as const;
const flexJustify = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between' } as const;
const track = (t: Track) => (typeof t === 'number' ? pxv(t) : t);

export function layoutCss(layout: Layout): Css {
  if (layout.type === 'stack') {
    const css: Css = {
      display: 'flex',
      'flex-direction': layout.direction === 'vertical' ? 'column' : 'row',
      gap: pxv(layout.gap),
    };
    if (layout.align) css['align-items'] = flexAlign[layout.align];
    if (layout.justify) css['justify-content'] = flexJustify[layout.justify];
    if (layout.wrap) css['flex-wrap'] = 'wrap';
    return css;
  }
  if (layout.type === 'grid') {
    const css: Css = {
      display: 'grid',
      'grid-template-columns': layout.columns.map(track).join(' '),
      'column-gap': pxv(layout.gap),
      'row-gap': pxv(layout.rowGap ?? layout.gap),
    };
    if (layout.rows?.length) css['grid-template-rows'] = layout.rows.map(track).join(' ');
    if (layout.align) css['align-items'] = flexAlign[layout.align];
    return css;
  }
  return { display: 'block' };
}

/** Box styles. Sizing depends on the parent's layout, like CSS itself. */
export function boxCss(style: Box, parent: Layout | null): Css {
  const css: Css = {};
  const horizontal = parent?.type === 'stack' && parent.direction === 'horizontal';
  const vertical = parent?.type === 'stack' && parent.direction === 'vertical';
  const pinned = !!style.pin || parent?.type === 'free';

  if (pinned) {
    css.position = 'absolute';
    const pin = style.pin ?? {};
    for (const side of ['top', 'right', 'bottom', 'left'] as const) if (pin[side] !== undefined) css[side] = pxv(pin[side]);
    if (pin.width !== undefined) css.width = pxv(pin.width);
    if (pin.height !== undefined) css.height = pxv(pin.height);
  } else {
    const { width, height } = style;
    if (typeof width === 'number') {
      css.width = pxv(width);
      if (horizontal) css.flex = `0 0 ${pxv(width)}`;
    } else if (width === 'fill') {
      if (horizontal) Object.assign(css, { flex: '1 1 0px', 'min-width': '0px' });
      else if (vertical) css['align-self'] = 'stretch';
      else css.width = '100%';
    } else if (typeof width === 'string' && width.endsWith('%')) {
      css.width = width;
      if (horizontal) css.flex = `0 0 ${width}`;
    } else if (width === 'hug') {
      Object.assign(css, { width: 'fit-content', 'max-width': '100%' });
      if (horizontal) css.flex = 'none';
    } else if (horizontal) {
      css['flex-shrink'] = '0';
    }
    if (typeof height === 'number') {
      css.height = pxv(height);
      if (vertical) css['flex-shrink'] = '0';
    } else if (typeof height === 'string' && height.endsWith('%')) {
      css.height = height;
    } else if (height === 'fill') {
      if (vertical) Object.assign(css, { flex: '1 1 0px', 'min-height': '0px' });
      else if (horizontal) css['align-self'] = 'stretch';
      else css.height = '100%';
    }
    if (style.alignSelf) css['align-self'] = flexAlign[style.alignSelf];
    if (style.span) css['grid-column'] = style.span === 'full' ? '1 / -1' : `span ${style.span}`;
    if (style.rowSpan) css['grid-row'] = `span ${style.rowSpan}`;
  }
  if (style.minWidth !== undefined) css['min-width'] = pxv(style.minWidth);
  if (style.minHeight !== undefined) css['min-height'] = pxv(style.minHeight);
  if (style.maxWidth !== undefined) css['max-width'] = pxv(style.maxWidth);
  if (style.margin) css.margin = insets(style.margin);
  if (style.padding) css.padding = insets(style.padding);
  // Longhands only: Chromium loses var() inside a `background` shorthand when inline styles are touched.
  if (style.fill) {
    if (typeof style.fill === 'string') css['background-color'] = fillCss(style.fill);
    else css['background-image'] = fillCss(style.fill);
  }
  if (style.radius) css['border-radius'] = pxv(style.radius);
  if (style.border && style.border.width > 0) {
    const value = `${pxv(style.border.width)} ${style.border.style ?? 'solid'} ${cssColor(style.border.color)}`;
    if (!style.border.sides || style.border.sides.length === 4) css.border = value;
    else for (const side of style.border.sides) css[`border-${side}`] = value;
  }
  if (style.opacity !== undefined && style.opacity < 1) css.opacity = String(style.opacity);
  if (style.shadow) css['box-shadow'] = shadows[style.shadow];
  if (style.clip) css.overflow = 'hidden';
  if (style.rotate) css.transform = `rotate(${style.rotate}deg)`;
  return css;
}

const shadows = {
  sm: '0 1px 2px rgba(15,20,30,.06), 0 1px 4px rgba(15,20,30,.06)',
  md: '0 4px 16px rgba(15,20,30,.10)',
  lg: '0 18px 44px rgba(15,20,30,.16)',
};

/** Effective text style: theme role defaults, then node overrides. */
export function resolveTextStyle(node: Pick<TextNode, 'role' | 'text'>, theme: Theme): TextStyle {
  return { ...theme.text.body, ...theme.text[node.role], ...node.text };
}

export function textCss(style: TextStyle): Css {
  const css: Css = {};
  if (style.font) css['font-family'] = cssFont(style.font);
  if (style.size) css['font-size'] = pxv(style.size);
  if (style.weight) css['font-weight'] = String(style.weight);
  if (style.lineHeight) css['line-height'] = String(style.lineHeight);
  if (style.tracking) css['letter-spacing'] = `${style.tracking}em`;
  if (style.transform && style.transform !== 'none') css['text-transform'] = style.transform;
  if (style.color) css.color = cssColor(style.color);
  if (style.align) css['text-align'] = style.align;
  if (style.italic) css['font-style'] = 'italic';
  if (style.hanging) Object.assign(css, { 'padding-left': '2em', 'text-indent': '-2em' });
  css['--pgap'] = pxv(style.paragraphGap ?? 0);
  return css;
}

export function parentLayout(doc: PageDoc, parentId: string | null): Layout | null {
  if (!parentId) return null;
  const parent = doc.nodes[parentId];
  return parent?.type === 'frame' ? parent.layout : null;
}

/** All declarations for one node's element. */
export function nodeCss(doc: PageDoc, node: PageNode, parent: Layout | null, isPage = false): Css {
  const css: Css = isPage ? { position: 'relative', width: pxv(doc.size.width), height: pxv(doc.size.height) } : {};
  const box = isPage ? { ...node.style, width: undefined, height: undefined, pin: undefined } : node.style;
  Object.assign(css, boxCss(box, isPage ? null : parent));
  if (node.type === 'frame') {
    Object.assign(css, layoutCss(node.layout));
    if (!css.position) css.position = 'relative';
  } else if (node.type === 'text') {
    Object.assign(css, textCss(resolveTextStyle(node, doc.theme)));
  } else if (node.type === 'shape') {
    if (node.shape === 'ellipse') css['border-radius'] = '50%';
    if (node.shape === 'line' && !node.style.height) css.height = '0px';
  } else if (node.type === 'graphic') {
    if (node.tint) css.color = cssColor(node.tint);
  }
  return css;
}

export function cssText(css: Css) {
  return Object.entries(css).map(([k, v]) => `${k}:${v}`).join(';');
}

/** Theme as CSS custom properties, set on the document root. */
export function themeVars(theme: Theme): Css {
  const css: Css = {};
  for (const [name, value] of Object.entries(theme.colors)) css[`--c-${name}`] = value;
  for (const [key, value] of Object.entries(theme.fonts)) css[`--f-${key}`] = value;
  return css;
}

/** Rules shared by every renderer. Scoped under `.dfp-doc`. */
export const BASE_CSS = `
.dfp-doc{--c-highlight:#fff0a8}
.dfp-doc *,.dfp-doc *::before,.dfp-doc *::after{box-sizing:border-box}
.dfp-page{overflow:hidden;background:var(--c-paper,#fff);flex:none}
.dfp-text{min-width:0;overflow-wrap:break-word}
.dfp-text>*,.dfp-text>.ProseMirror>*{margin:0}
.dfp-text>*+*,.dfp-text>.ProseMirror>*+*{margin-top:var(--pgap,0px)}
.dfp-text :is(h1,h2,h3,h4){font-size:inherit;line-height:inherit;font-weight:inherit;letter-spacing:inherit}
.dfp-text :is(ul,ol){padding-left:1.25em}.dfp-text li>p{margin:0}
.dfp-text blockquote{border-left:2px solid var(--c-line,#ccc);padding-left:.8em}
.dfp-text a{color:inherit;text-decoration:underline;text-underline-offset:.15em}
.dfp-text .df-citation{font-style:normal;color:var(--c-accent,#2f5d50);white-space:nowrap}
.dfp-graphic{display:block;line-height:0}.dfp-graphic>svg{width:100%;height:100%;display:block}
.dfp-image{display:block;object-fit:cover}
`;
