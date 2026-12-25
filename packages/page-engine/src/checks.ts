import type { Diagnostic } from '@da-editor/contract';
import { plainText } from '@da-editor/rich-text';
import { resolveTextStyle } from './css';
import { BUNDLED_FONT_FAMILIES, type PageDoc, type PageNode, type Theme } from './model';
import { ancestors, walk } from './tree';

/* ----------------------------------------------------------------- color */

function hex(theme: Theme, color: string | undefined): string | null {
  if (!color) return null;
  const value = color.startsWith('$') ? theme.colors[color.slice(1)] : color;
  return value ?? null;
}
function rgba(value: string): [number, number, number, number] {
  const h = value.slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
}
function blend(top: string, bottom: string): [number, number, number] {
  const [r, g, b, a] = rgba(top), [R, G, B] = rgba(bottom);
  return [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a)];
}
function luminance([r, g, b]: [number, number, number]) {
  const c = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}
export function contrastRatio(fg: [number, number, number], bg: [number, number, number]) {
  const a = luminance(fg), b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The solid color painted behind a node (nearest ancestor fill, else the page paper). */
export function backgroundOf(doc: PageDoc, id: string): string {
  const chain = [id, ...ancestors(doc, id)];
  const layers: string[] = [];
  for (const nid of chain) {
    const fill = doc.nodes[nid]?.style.fill;
    if (!fill) continue;
    if (typeof fill !== 'string') {
      const stop = hex(doc.theme, fill.stops[0]?.[0]);
      if (stop) layers.push(stop);
      break;
    }
    const value = hex(doc.theme, fill);
    if (value) {
      layers.push(value);
      if (rgba(value)[3] >= 1) break;
    }
  }
  let base = hex(doc.theme, '$paper') ?? '#ffffff';
  for (const layer of layers.reverse()) {
    const [r, g, b] = blend(layer, base);
    base = `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
  }
  return base;
}

/* ---------------------------------------------------------------- checks */

const headingRoles = new Set(['display', 'title', 'heading', 'subheading', 'stat']);

/** Static checks that need no layout. Deterministic; safe to run after every edit. */
export function designChecks(doc: PageDoc): Diagnostic[] {
  const out: Diagnostic[] = [];
  const offTheme = new Set<string>();
  const themeHex = new Set(Object.values(doc.theme.colors));
  const noteColor = (color?: string) => {
    if (color && !color.startsWith('$') && !themeHex.has(color)) offTheme.add(color);
  };
  walk(doc, (node: PageNode) => {
    if (typeof node.style.fill === 'string') noteColor(node.style.fill);
    if (node.type === 'text') {
      const style = resolveTextStyle(node, doc.theme);
      noteColor(node.text.color);
      const text = plainText(node.content).trim();
      if (!text && !node.placeholder) out.push({ code: 'empty-text', severity: 'warning', nodeId: node.id, message: 'An empty text box will print as a gap.' });
      if (!text && node.placeholder) out.push({ code: 'unfilled', severity: 'warning', nodeId: node.id, message: `"${node.placeholder}" still needs content.` });
      const size = style.size ?? 14;
      if (size < 8) out.push({ code: 'tiny-text', severity: 'warning', nodeId: node.id, message: `Text at ${size}px is too small to read in print.` });
      const fg = hex(doc.theme, style.color) ?? '#000000';
      const bg = backgroundOf(doc, node.id);
      const ratio = contrastRatio(blend(fg, bg), rgba(bg).slice(0, 3) as [number, number, number]);
      const large = size >= 24 || (size >= 18.66 && (style.weight ?? 400) >= 700);
      const needed = large ? 3 : 4.5;
      if (text && ratio < needed) out.push({ code: 'contrast', severity: ratio < needed - 1 ? 'warning' : 'info', nodeId: node.id, message: `Text contrast is ${ratio.toFixed(1)}:1 (needs ${needed}:1).` });
      if (headingRoles.has(node.role) && text.length > 140) out.push({ code: 'long-heading', severity: 'info', nodeId: node.id, message: 'This heading is long; consider moving detail into body text.' });
    }
    if (node.type === 'image' && !node.alt.trim()) out.push({ code: 'alt-text', severity: 'warning', nodeId: node.id, message: 'Add a short description for this image.' });
  });
  if (offTheme.size > 4) out.push({ code: 'off-theme', severity: 'info', message: `${offTheme.size} colors are outside the theme; theme colors keep pages consistent.` });
  for (const [key, stack] of Object.entries(doc.theme.fonts)) {
    const first = stack.split(',')[0]!.replace(/['"]/g, '').trim();
    if (!BUNDLED_FONT_FAMILIES.includes(first)) out.push({ code: 'font', severity: 'warning', message: `Font "${first}" (${key}) is not bundled; exports may substitute it.` });
  }
  return out;
}

/* ------------------------------------------------------- layout measures */

export type PageMeasure = {
  pageId: string;
  /** Lowest y (page coordinates, px) flow content may reach. */
  limit: number;
  /** Direct flow children of the page, in order, excluding header/footer chrome and pinned nodes. */
  flow: Array<{ id: string; top: number; bottom: number; paragraphs?: Array<{ top: number; bottom: number }> }>;
};
export type BoxMeasure = { id: string; scrollHeight: number; clientHeight: number };

/** Checks that need real layout (supplied by whoever rendered the page). */
export function layoutChecks(doc: PageDoc, pages: PageMeasure[], boxes: BoxMeasure[] = []): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const page of pages) {
    const over = page.flow.find((f) => f.bottom > page.limit + 1);
    if (over)
      out.push(
        doc.mode === 'slides'
          ? { code: 'slide-overflow', severity: 'error', nodeId: over.id, message: 'Content runs past the slide edge. Shorten it or split the slide.' }
          : { code: 'page-overflow', severity: 'warning', nodeId: over.id, message: 'Content runs past the bottom of this page.' },
      );
  }
  for (const box of boxes) {
    if (box.scrollHeight <= box.clientHeight + 1) continue;
    const node = doc.nodes[box.id];
    const name = node?.name ? `“${node.name}”` : 'this box';
    out.push({
      code: 'clipped', severity: 'warning', nodeId: box.id,
      message: node?.type === 'frame' ? `Content is cut off in ${name}. Move or shorten something inside it.` : 'Text is cut off; make the box taller or the text shorter.',
    });
  }
  return out;
}
