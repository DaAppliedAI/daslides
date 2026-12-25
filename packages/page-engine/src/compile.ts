import { parseDocument } from 'htmlparser2';
import render from 'dom-serializer';
import { Element, Text, type ChildNode } from 'domhandler';
import type { Diagnostic } from '@da-editor/contract';
import type { RichMark, RichNode, RichText } from '@da-editor/rich-text';
import {
  ENGINE, FORMAT_VERSION, PAGE_SIZES, idSchema, textRoles,
  type Box, type DocMode, type Fill, type FrameNode, type Layout, type PageDoc, type PageNode, type TextNode, type TextRole, type TextStyle, type Theme, type Track,
} from './model';
import { matches, parseColor, parseDeclarations, parseLength, parseStylesheet, resolveVars, splitTop, type Declaration, type MatchTarget, type Rule } from './cssparse';
import { sanitizeSvg } from './svg';
import { academicTheme } from './themes';

export type CompileOptions = {
  theme?: Theme;
  mode?: DocMode;
  size?: { width: number; height: number };
  title?: string;
  documentId?: string;
  /** Deterministic id prefix (tests); otherwise random. */
  idPrefix?: string;
  /** Ids that already exist elsewhere and must not be reused by `data-id`. */
  reservedIds?: ReadonlySet<string>;
};

export type CompileResult = {
  doc: PageDoc;
  diagnostics: Diagnostic[];
};

export type FragmentResult = {
  roots: string[];
  nodes: Record<string, PageNode>;
  theme: Theme;
  diagnostics: Diagnostic[];
};

/* ---------------------------------------------------------------- styles */

type TextProps = {
  color: string; colorRaw: string; family: string; size: number; weight: number; italic: boolean;
  lineHeight: number | 'normal'; tracking: number; transform: 'none' | 'uppercase' | 'lowercase'; align: 'left' | 'center' | 'right' | 'justify';
  decoration: string;
};
type Info = { el: Element; tag: string; decl: Map<string, string>; text: TextProps; display: string; parent: Info | null; blockified: boolean };

const inlineTags = new Set(['a', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins', 'sub', 'sup', 'small', 'mark', 'code', 'kbd', 'abbr', 'cite', 'time', 'label', 'q', 'br', 'font', 'data', 'var', 'samp', 'bdi', 'bdo', 'wbr']);
const textBlockTags = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'figcaption', 'dt', 'dd', 'pre', 'address', 'caption', 'legend', 'ul', 'ol']);
const droppedTags = new Set(['script', 'style', 'head', 'meta', 'link', 'title', 'template', 'noscript', 'iframe', 'object', 'embed', 'video', 'audio', 'canvas', 'button', 'input', 'select', 'textarea', 'form', 'dialog', 'nav-toolbar']);
const harmless = new Set([
  'box-sizing', 'cursor', 'outline', 'outline-offset', 'transition', 'user-select', 'font-feature-settings', 'font-variant-numeric', 'text-rendering', 'page-break-after',
  'page-break-before', 'page-break-inside', 'break-after', 'break-before', 'break-inside', 'list-style', 'list-style-type', 'list-style-position', 'vertical-align', 'white-space',
  'word-break', 'overflow-wrap', 'word-wrap', 'hyphens', 'z-index', 'isolation', 'pointer-events', 'appearance', 'object-fit', 'print-color-adjust', '-webkit-print-color-adjust',
  'color-scheme', 'text-wrap', 'font-optical-sizing', 'will-change', 'text-underline-offset', 'text-decoration-thickness', 'font-kerning', '-webkit-font-smoothing',
  'font-synthesis', 'max-height', 'flex-shrink', 'flex-basis', 'content', 'counter-reset', 'counter-increment', 'orphans', 'widows', 'text-indent', 'tab-size', 'overflow-x', 'overflow-y',
]);
const supported = new Set([
  'display', 'flex-direction', 'flex-wrap', 'flex-flow', 'gap', 'row-gap', 'column-gap', 'grid-gap', 'align-items', 'justify-content', 'align-self', 'justify-self', 'flex', 'flex-grow',
  'grid-template-columns', 'grid-template-rows', 'grid-column', 'grid-row', 'grid-column-end', 'width', 'height', 'min-width', 'min-height', 'max-width', 'margin', 'margin-top',
  'margin-right', 'margin-bottom', 'margin-left', 'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'background', 'background-color', 'background-image', 'border',
  'border-top', 'border-right', 'border-bottom', 'border-left', 'border-color', 'border-width', 'border-style', 'border-radius', 'color', 'font', 'font-family', 'font-size',
  'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-transform', 'text-align', 'text-decoration', 'text-decoration-line', 'opacity', 'box-shadow', 'overflow',
  'position', 'top', 'right', 'bottom', 'left', 'transform', 'visibility', 'inset',
]);

function uaDefaults(tag: string): Declaration[] {
  const d = (prop: string, value: string): Declaration => ({ prop, value, important: false });
  const heading = (size: string, margin: string) => [d('font-size', size), d('font-weight', '700'), d('margin', `${margin} 0`)];
  switch (tag) {
    case 'h1': return heading('2em', '.67em');
    case 'h2': return heading('1.5em', '.83em');
    case 'h3': return heading('1.17em', '1em');
    case 'h4': return heading('1em', '1.33em');
    case 'h5': return heading('.83em', '1.67em');
    case 'h6': return heading('.67em', '2.33em');
    case 'p': return [d('margin', '1em 0')];
    case 'ul': case 'ol': return [d('margin', '1em 0')];
    case 'blockquote': case 'figure': return [d('margin', '1em 40px')];
    case 'strong': case 'b': case 'th': return [d('font-weight', '700')];
    case 'em': case 'i': case 'cite': return [d('font-style', 'italic')];
    case 'small': return [d('font-size', '.83em')];
    case 'u': case 'ins': return [d('text-decoration', 'underline')];
    case 's': case 'del': return [d('text-decoration', 'line-through')];
    case 'hr': return [d('border-top', '1px solid #cccccc'), d('margin', '.5em 0')];
    case 'mark': return [d('background-color', '#fff0a8')];
    case 'sub': case 'sup': return [d('font-size', '.83em')];
    default: return [];
  }
}

/* ------------------------------------------------------------ the compiler */

class Compiler {
  rules: Rule[] = [];
  vars = new Map<string, string>();
  theme: Theme;
  diagnostics = new Map<string, Diagnostic & { count: number }>();
  ids = new Set<string>();
  counter = 0;
  rootFont = 16;
  pageWidth: number = PAGE_SIZES.letter.width;

  constructor(private options: CompileOptions) {
    const base = options.theme ?? academicTheme;
    this.theme = { ...base, colors: { ...base.colors }, fonts: { ...base.fonts }, text: { ...base.text } };
    for (const id of options.reservedIds ?? []) this.ids.add(id);
    this.themeVars();
  }

  /** Authoring HTML references the theme as --c-name / --f-key. */
  themeVars() {
    for (const [name, value] of Object.entries(this.theme.colors)) this.vars.set(`--c-${name}`, value);
    for (const [key, value] of Object.entries(this.theme.fonts)) this.vars.set(`--f-${key}`, value);
  }

  note(code: string, severity: Diagnostic['severity'], message: string, nodeId?: string) {
    const key = `${code}|${message}`;
    const existing = this.diagnostics.get(key);
    if (existing) existing.count++;
    else this.diagnostics.set(key, { code, severity, message, count: 1, ...(nodeId ? { nodeId } : {}) });
  }

  list(): Diagnostic[] {
    return [...this.diagnostics.values()].map(({ count, ...d }) => (count > 1 ? { ...d, message: `${d.message} (${count}×)` } : d));
  }

  id(kind: string, el?: Element): string {
    const wanted = el?.attribs['data-id'];
    if (wanted && idSchema.safeParse(wanted).success && !this.ids.has(wanted)) {
      this.ids.add(wanted);
      return wanted;
    }
    let id: string;
    do {
      id = this.options.idPrefix !== undefined ? `${this.options.idPrefix}${kind}${(this.counter++).toString(36)}` : `${kind}${Math.random().toString(36).slice(2, 8)}`;
    } while (this.ids.has(id));
    this.ids.add(id);
    return id;
  }

  /* -------------------------------------------------------------- cascade */

  loadStyles(root: Element | ChildNode[]) {
    const css: string[] = [];
    const visit = (nodes: ChildNode[]) => {
      for (const node of nodes) {
        if (!(node instanceof Element)) continue;
        if (node.name.toLowerCase() === 'style') css.push(node.children.map((c) => (c instanceof Text ? c.data : '')).join(''));
        else visit(node.children);
      }
    };
    visit(Array.isArray(root) ? root : [root]);
    const sheet = parseStylesheet(css.join('\n'));
    this.rules = sheet.rules.sort((a, b) => a.specificity - b.specificity || a.order - b.order);
    for (const [k, v] of sheet.vars) this.vars.set(k, v);
    for (const selector of new Set(sheet.skippedSelectors.filter((sel) => !/^\.dfp-doc /.test(sel)))) this.note('css-selector', 'warning', `Ignored CSS rule "${selector}": use simple class, tag or id selectors.`);
    for (const at of new Set(sheet.skippedAtRules)) this.note('css-at-rule', 'info', `Ignored ${at} block.`);
    // Colors declared as variables become named theme colors.
    for (const [name, value] of this.vars) {
      const color = parseColor(resolveVars(value, this.vars));
      const key = name.slice(2).toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^[^a-z]+/, '').slice(0, 32);
      if (color && color !== 'transparent' && key && !/^(c|f)-/.test(key)) this.theme.colors[key] = color;
    }
    this.themeVars();
  }

  cascade(el: Element, isRoot: boolean): Map<string, string> {
    const tag = el.name.toLowerCase();
    const target: MatchTarget = {
      tag,
      id: el.attribs.id,
      classes: (el.attribs.class ?? '').split(/\s+/).filter(Boolean),
      attrs: Object.fromEntries(Object.entries(el.attribs).map(([k, v]) => [k.toLowerCase(), v])),
      isRoot,
    };
    const normal: Declaration[] = [...uaDefaults(tag), ...this.roleLayer(el)];
    const important: Declaration[] = [];
    for (const rule of this.rules) {
      if (!matches(rule.selector, target)) continue;
      for (const d of rule.decls) (d.important ? important : normal).push(d);
    }
    for (const d of parseDeclarations(el.attribs.style ?? '')) {
      if (d.prop === '--pgap') normal.push(d);
      else if (d.prop.startsWith('--')) this.vars.set(d.prop, d.value);
      else (d.important ? important : normal).push(d);
    }
    const out = new Map<string, string>();
    for (const d of [...normal, ...important]) out.set(d.prop, d.value);
    expandShorthands(out);
    return out;
  }

  /** A text role's theme defaults, applied beneath the element's own styles. */
  roleLayer(el: Element): Declaration[] {
    const role = el.attribs['data-role'];
    if (!role || !(textRoles as readonly string[]).includes(role)) return [];
    const style: TextStyle = { ...this.theme.text.body, ...this.theme.text[role as TextRole] };
    const d = (prop: string, value: string | number | undefined): Declaration[] => (value === undefined ? [] : [{ prop, value: String(value), important: false }]);
    return [
      ...d('font-family', style.font ? this.theme.fonts[style.font] : undefined),
      ...d('font-size', style.size !== undefined ? `${style.size}px` : undefined),
      ...d('font-weight', style.weight),
      ...d('line-height', style.lineHeight),
      ...d('letter-spacing', style.tracking !== undefined ? `${style.tracking}em` : '0'),
      ...d('text-transform', style.transform ?? 'none'),
      ...d('text-align', style.align ?? 'left'),
      ...d('font-style', style.italic ? 'italic' : 'normal'),
      ...d('color', style.color ? (style.color.startsWith('$') ? `var(--c-${style.color.slice(1)})` : style.color) : undefined),
      ...(style.paragraphGap !== undefined ? d('--pgap', `${style.paragraphGap}px`) : []),
    ];
  }

  value(decl: Map<string, string>, prop: string) {
    const raw = decl.get(prop);
    return raw === undefined ? undefined : resolveVars(raw, this.vars).trim();
  }

  /** `$token` when the value names a theme color, otherwise hex. */
  color(raw: string | undefined): string | null {
    if (!raw) return null;
    const direct = raw.trim().match(/^var\(\s*--([\w-]+)\s*(,[^)]*)?\)$/);
    const resolved = parseColor(resolveVars(raw, this.vars));
    if (!resolved || resolved === 'transparent') return resolved === 'transparent' ? 'transparent' : null;
    if (direct) {
      const key = direct[1]!.toLowerCase().replace(/^c-/, '');
      if (this.theme.colors[key] === resolved) return `$${key}`;
    }
    for (const [name, value] of Object.entries(this.theme.colors)) if (value === resolved) return `$${name}`;
    return resolved;
  }

  inheritText(decl: Map<string, string>, parent: TextProps | null, tag: string): TextProps {
    const p: TextProps = parent ?? {
      color: '#000000', colorRaw: '#000000', family: 'Times New Roman, serif', size: 16, weight: 400, italic: false,
      lineHeight: 'normal', tracking: 0, transform: 'none', align: 'left', decoration: '',
    };
    const t: TextProps = { ...p, decoration: '' };
    const size = this.value(decl, 'font-size');
    if (size) {
      const keywords: Record<string, number> = { smaller: p.size * 0.83, larger: p.size * 1.2, small: 13, medium: 16, large: 18, 'x-large': 24, 'xx-large': 32 };
      t.size = keywords[size] ?? parseLength(size, { fontSize: p.size, rootFontSize: this.rootFont, percentOf: p.size }) ?? p.size;
    }
    const colorRaw = decl.get('color');
    if (colorRaw) {
      const c = this.color(colorRaw);
      if (c && c !== 'transparent') {
        t.color = c;
        t.colorRaw = colorRaw;
      }
    }
    const family = this.value(decl, 'font-family');
    if (family) t.family = family;
    const weight = this.value(decl, 'font-weight');
    if (weight) t.weight = weight === 'bold' ? 700 : weight === 'normal' ? 400 : weight === 'bolder' ? Math.min(900, p.weight + 300) : weight === 'lighter' ? Math.max(100, p.weight - 300) : Number(weight) || p.weight;
    const style = this.value(decl, 'font-style');
    if (style) t.italic = style === 'italic' || style === 'oblique';
    const lh = this.value(decl, 'line-height');
    if (lh) {
      if (lh === 'normal') t.lineHeight = 'normal';
      else if (/^\d*\.?\d+$/.test(lh)) t.lineHeight = parseFloat(lh);
      else {
        const px = parseLength(lh, { fontSize: t.size, rootFontSize: this.rootFont, percentOf: t.size });
        if (px !== null) t.lineHeight = Math.round((px / t.size) * 1000) / 1000;
      }
    } else if (size && parent) {
      // Unitless line-height inherits as a ratio, which is what we store.
    }
    const ls = this.value(decl, 'letter-spacing');
    if (ls) {
      if (ls === 'normal') t.tracking = 0;
      else if (ls.endsWith('em') && !ls.endsWith('rem')) t.tracking = parseFloat(ls);
      else {
        const px = parseLength(ls, { fontSize: t.size, rootFontSize: this.rootFont });
        if (px !== null) t.tracking = Math.round((px / t.size) * 1000) / 1000;
      }
    }
    const tt = this.value(decl, 'text-transform');
    if (tt === 'uppercase' || tt === 'lowercase' || tt === 'none') t.transform = tt;
    const ta = this.value(decl, 'text-align');
    if (ta) t.align = ta === 'center' ? 'center' : ta === 'right' || ta === 'end' ? 'right' : ta === 'justify' ? 'justify' : 'left';
    const deco = this.value(decl, 'text-decoration') ?? this.value(decl, 'text-decoration-line');
    if (deco) t.decoration = deco;
    void tag;
    return t;
  }

  info(el: Element, parent: Info | null): Info {
    const tag = el.name.toLowerCase();
    const decl = this.cascade(el, tag === 'html');
    for (const prop of decl.keys()) {
      if (supported.has(prop) || harmless.has(prop) || prop === '--pgap' || prop.startsWith('-webkit-') || prop.startsWith('-moz-')) continue;
      this.note('css-property', 'warning', `Unsupported CSS property "${prop}" was ignored.`);
    }
    const parentDisplay = parent?.display ?? 'block';
    const blockified = /flex|grid/.test(parentDisplay);
    let display = this.value(decl, 'display') ?? (inlineTags.has(tag) ? 'inline' : 'block');
    if (blockified && display.startsWith('inline')) display = display.replace('inline-', '').replace(/^inline$/, 'block');
    return { el, tag, decl, display, parent, blockified, text: this.inheritText(decl, parent?.text ?? null, tag) };
  }

  isInlineLevel(node: ChildNode, parent: Info): boolean {
    if (node instanceof Text) return true;
    if (!(node instanceof Element)) return false;
    const tag = node.name.toLowerCase();
    if (/flex|grid/.test(parent.display)) return false;
    if (tag === 'img' || tag === 'svg') return false;
    if (!inlineTags.has(tag)) return false;
    const display = resolveVars(this.cascade(node, false).get('display') ?? 'inline', this.vars).trim();
    return display === 'inline';
  }

  hidden(info: Info) {
    return this.value(info.decl, 'display') === 'none' || this.value(info.decl, 'visibility') === 'hidden' || 'hidden' in info.el.attribs || info.el.attribs['data-export'] === 'skip';
  }

  /* -------------------------------------------------------------- boxes */

  length(value: string | undefined, info: Info, percentOf?: number) {
    if (value === undefined) return null;
    return parseLength(value, { fontSize: info.text.size, rootFontSize: this.rootFont, ...(percentOf !== undefined ? { percentOf } : {}) });
  }

  insets(info: Info, prefix: 'margin' | 'padding'): [number, number, number, number] | undefined {
    const sides = ['top', 'right', 'bottom', 'left'].map((side) => {
      const raw = this.value(info.decl, `${prefix}-${side}`);
      if (raw === undefined || raw === 'auto') return 0;
      const px = this.length(raw, info, this.pageWidth);
      if (px === null) this.note('css-value', 'info', `Approximated ${prefix} "${raw}".`);
      return px ?? 0;
    }) as [number, number, number, number];
    return sides.some((v) => v !== 0) ? sides.map((v) => Math.round(v * 100) / 100) as [number, number, number, number] : undefined;
  }

  fill(info: Info): Fill | undefined {
    const image = this.value(info.decl, 'background-image');
    const bg = (image && /gradient/.test(image) ? image : undefined) ?? this.value(info.decl, 'background-color') ?? this.value(info.decl, 'background');
    const rawBg = (image && /gradient/.test(image) ? info.decl.get('background-image') : undefined) ?? info.decl.get('background-color') ?? info.decl.get('background');
    if (!bg) return undefined;
    const gradient = bg.match(/linear-gradient\((.+)\)\s*$/);
    if (gradient) {
      const parts = splitTop(gradient[1]!, ',');
      let angle = 180;
      if (/deg$/.test(parts[0]!)) angle = parseFloat(parts.shift()!);
      else if (/^to /.test(parts[0]!)) {
        const dir = parts.shift()!;
        angle = dir.includes('right') ? 90 : dir.includes('left') ? 270 : dir.includes('top') ? 0 : 180;
      }
      const stops = parts.map((part, i) => {
        const [c, pos] = splitTop(part, ' ');
        const color = this.color(c!) ?? '#000000';
        return [color === 'transparent' ? '#ffffff00' : color, pos ? parseFloat(pos) : (i / Math.max(1, parts.length - 1)) * 100] as [string, number];
      });
      if (stops.length >= 2) return { type: 'linear', angle, stops: stops.slice(0, 8) };
    }
    if (/url\(/.test(bg)) this.note('css-value', 'warning', 'Background images are not supported; add an image element instead.');
    const firstColor = splitTop(rawBg ?? bg, ' ').map((token) => this.color(token)).find((c) => c);
    return firstColor && firstColor !== 'transparent' ? firstColor : undefined;
  }

  border(info: Info): Box['border'] {
    const sides = ['top', 'right', 'bottom', 'left'] as const;
    const parsed = sides.map((side) => {
      const raw = info.decl.get(`border-${side}`);
      if (!raw) return null;
      const tokens = splitTop(resolveVars(raw, this.vars), ' ');
      if (tokens.includes('none') || tokens.includes('0')) return null;
      let width = 1, style: 'solid' | 'dashed' | 'dotted' = 'solid', color = '#000000';
      for (const token of splitTop(raw, ' ')) {
        const resolved = resolveVars(token, this.vars);
        const px = parseLength(resolved, { fontSize: info.text.size });
        if (px !== null) width = px;
        else if (/^(solid|dashed|dotted|double|groove|ridge|inset|outset)$/.test(resolved)) style = resolved === 'dashed' || resolved === 'dotted' ? resolved : 'solid';
        else color = this.color(token) ?? color;
      }
      return width > 0 ? { width, style, color } : null;
    });
    const present = parsed.map((p, i) => (p ? sides[i]! : null)).filter((s): s is (typeof sides)[number] => !!s);
    const first = parsed.find((p) => p);
    if (!first) return undefined;
    if (parsed.some((p) => p && (p.width !== first.width || p.color !== first.color))) this.note('css-value', 'info', 'Sides with different border styles were unified.');
    return { width: Math.round(first.width * 100) / 100, color: first.color === 'transparent' ? '#00000000' : first.color, ...(first.style !== 'solid' ? { style: first.style } : {}), ...(present.length < 4 ? { sides: present } : {}) };
  }

  box(info: Info, parentLayout: Layout | null): Box {
    const box: Box = {};
    const d = info.decl;
    const position = this.value(d, 'position');
    const width = this.value(d, 'width'), height = this.value(d, 'height');
    const horizontal = parentLayout?.type === 'stack' && parentLayout.direction === 'horizontal';
    if (position === 'absolute' || position === 'fixed') {
      if (position === 'fixed') this.note('css-value', 'info', 'Fixed positioning became absolute positioning on the page.');
      const pin: NonNullable<Box['pin']> = {};
      for (const side of ['top', 'right', 'bottom', 'left'] as const) {
        const px = this.length(this.value(d, side), info, side === 'top' || side === 'bottom' ? PAGE_SIZES.letter.height : this.pageWidth);
        if (px !== null) pin[side] = Math.round(px * 100) / 100;
      }
      const w = this.length(width, info), h = this.length(height, info);
      if (w !== null) pin.width = w;
      if (h !== null) pin.height = h;
      if (pin.top === undefined && pin.bottom === undefined) pin.top = 0;
      if (pin.left === undefined && pin.right === undefined) pin.left = 0;
      box.pin = pin;
    } else {
      const sizeOf = (value: string | undefined, axis: 'width' | 'height') => {
        if (!value || value === 'auto') return undefined;
        if (value === 'fit-content' || value === 'max-content' || value === 'min-content') return 'hug' as const;
        if (value.endsWith('%')) {
          const pct = parseFloat(value);
          if (pct >= 99.5) return 'fill' as const;
          if (!(pct > 0)) return undefined;
          if (axis === 'height') this.note('css-value', 'info', 'Percentage heights depend on the parent height; check the result.');
          return `${Math.round(pct * 100) / 100}%`;
        }
        const px = this.length(value, info);
        return px === null ? undefined : Math.round(px * 100) / 100;
      };
      const w = sizeOf(width, 'width'), h = sizeOf(height, 'height');
      if (w !== undefined) box.width = w;
      if (h !== undefined) box.height = h;
      const flex = this.value(d, 'flex') ?? this.value(d, 'flex-grow');
      if (flex && parentLayout?.type === 'stack') {
        const grow = flex === 'auto' ? 1 : flex === 'none' ? 0 : parseFloat(flex.split(/\s+/)[0]!);
        if (grow > 0) {
          if (parentLayout.direction === 'horizontal') box.width = 'fill';
          else box.height = 'fill';
        } else {
          const basis = flex.split(/\s+/)[2];
          const px = basis ? this.length(basis, info) : null;
          if (px !== null && px !== undefined) {
            if (parentLayout.direction === 'horizontal') box.width = px;
            else box.height = px;
          }
        }
      }
      const minW = this.length(this.value(d, 'min-width'), info), minH = this.length(this.value(d, 'min-height'), info), maxW = this.length(this.value(d, 'max-width'), info);
      if (minW) box.minWidth = minW;
      if (minH) box.minHeight = minH;
      if (maxW) box.maxWidth = maxW;
      const gridColumn = this.value(d, 'grid-column');
      if (gridColumn && parentLayout?.type === 'grid') {
        const span = gridColumn.match(/span\s+(\d+)/);
        if (span) box.span = Number(span[1]);
        else if (/^1\s*\/\s*-1$/.test(gridColumn)) box.span = 'full';
        else {
          const range = gridColumn.match(/^(\d+)\s*\/\s*(\d+)$/);
          if (range) box.span = Math.max(1, Number(range[2]) - Number(range[1]));
        }
      }
      const gridRow = this.value(d, 'grid-row')?.match(/span\s+(\d+)/);
      if (gridRow) box.rowSpan = Number(gridRow[1]);
      const alignSelf = this.value(d, 'align-self');
      if (alignSelf) {
        const map: Record<string, Box['alignSelf']> = { 'flex-start': 'start', start: 'start', center: 'center', 'flex-end': 'end', end: 'end', stretch: 'stretch' };
        if (map[alignSelf]) box.alignSelf = map[alignSelf];
      }
      if (this.value(d, 'margin-left') === 'auto' && this.value(d, 'margin-right') === 'auto' && !horizontal) box.alignSelf = 'center';
    }
    const margin = this.insets(info, 'margin'), padding = this.insets(info, 'padding');
    if (margin && !box.pin) box.margin = margin;
    if (padding) box.padding = padding;
    const fill = this.fill(info);
    if (fill) box.fill = fill;
    const radius = this.value(d, 'border-radius');
    if (radius) {
      const first = splitTop(radius, ' ')[0]!;
      const px = first.endsWith('%') ? (parseFloat(first) >= 50 ? 999 : null) : this.length(first, info);
      if (px) box.radius = Math.round(px * 100) / 100;
      if (splitTop(radius, ' ').length > 1) this.note('css-value', 'info', 'Different corner radii were unified.');
    }
    const border = this.border(info);
    if (border) box.border = border;
    const opacity = this.value(d, 'opacity');
    if (opacity && parseFloat(opacity) < 1) box.opacity = Math.max(0, parseFloat(opacity));
    const shadow = this.value(d, 'box-shadow');
    if (shadow && shadow !== 'none') {
      const lengths = splitTop(splitTop(shadow, ',')[0]!, ' ').map((t) => parseLength(t, { fontSize: info.text.size })).filter((n): n is number => n !== null);
      const blur = lengths[2] ?? 0;
      box.shadow = blur <= 4 ? 'sm' : blur <= 24 ? 'md' : 'lg';
    }
    const overflow = this.value(d, 'overflow');
    if (overflow === 'hidden' || overflow === 'clip') box.clip = true;
    const transform = this.value(d, 'transform');
    if (transform && transform !== 'none') {
      const rotate = transform.match(/^rotate\((-?\d*\.?\d+)deg\)$/);
      if (rotate) box.rotate = parseFloat(rotate[1]!);
      else this.note('css-value', 'warning', `Transform "${transform}" is not supported and was ignored.`);
    }
    return box;
  }

  layout(info: Info): Layout {
    const d = info.decl;
    const display = info.display;
    const gapValues = (this.value(d, 'gap') ?? this.value(d, 'grid-gap'))?.split(/\s+/) ?? [];
    const rowGapRaw = this.value(d, 'row-gap') ?? gapValues[0];
    const colGapRaw = this.value(d, 'column-gap') ?? gapValues[1] ?? gapValues[0];
    const rowGap = this.length(rowGapRaw, info) ?? 0, colGap = this.length(colGapRaw, info) ?? 0;
    const alignMap: Record<string, 'start' | 'center' | 'end' | 'stretch' | 'baseline'> = { 'flex-start': 'start', start: 'start', center: 'center', 'flex-end': 'end', end: 'end', stretch: 'stretch', baseline: 'baseline', normal: 'stretch' };
    const align = alignMap[this.value(d, 'align-items') ?? ''];
    if (/flex/.test(display)) {
      const flow = this.value(d, 'flex-flow') ?? '';
      const dir = this.value(d, 'flex-direction') ?? (/column/.test(flow) ? 'column' : 'row');
      const direction = dir.startsWith('column') ? 'vertical' : 'horizontal';
      const justifyRaw = this.value(d, 'justify-content');
      const justifyMap: Record<string, 'start' | 'center' | 'end' | 'between'> = { 'flex-start': 'start', start: 'start', center: 'center', 'flex-end': 'end', end: 'end', 'space-between': 'between', 'space-around': 'between', 'space-evenly': 'between', normal: 'start' };
      if (justifyRaw === 'space-around' || justifyRaw === 'space-evenly') this.note('css-value', 'info', `justify-content "${justifyRaw}" became "space-between".`);
      const layout: Layout = { type: 'stack', direction, gap: Math.round((direction === 'vertical' ? rowGap : colGap) * 100) / 100 };
      if (align && align !== 'stretch') layout.align = align;
      const justify = justifyMap[justifyRaw ?? ''];
      if (justify && justify !== 'start') layout.justify = justify;
      if ((this.value(d, 'flex-wrap') ?? flow).includes('wrap') && !(this.value(d, 'flex-wrap') ?? flow).includes('nowrap')) layout.wrap = true;
      return layout;
    }
    if (/grid/.test(display)) {
      const columns = this.tracks(this.value(d, 'grid-template-columns'), info);
      const rows = this.tracks(this.value(d, 'grid-template-rows'), info);
      const layout: Layout = { type: 'grid', columns: columns.length ? columns : ['1fr'], gap: Math.round(colGap * 100) / 100 };
      if (rowGap !== colGap) layout.rowGap = Math.round(rowGap * 100) / 100;
      if (rows.length) layout.rows = rows;
      if (align && align !== 'stretch') layout.align = align;
      return layout;
    }
    return { type: 'stack', direction: 'vertical', gap: 0 };
  }

  tracks(value: string | undefined, info: Info): Track[] {
    if (!value || value === 'none') return [];
    const out: Track[] = [];
    const push = (token: string) => {
      const minmax = token.match(/^minmax\((.+),\s*(.+)\)$/);
      if (minmax) return push(minmax[2]!.trim());
      if (/^\d*\.?\d+fr$/.test(token)) return out.push(token);
      if (token === 'auto' || token === 'min-content' || token === 'max-content') return out.push('auto');
      if (token.endsWith('%')) {
        this.note('css-value', 'info', 'Percentage grid columns became fractions.');
        return out.push(`${parseFloat(token)}fr`);
      }
      const px = this.length(token, info);
      if (px !== null) return out.push(Math.round(px * 100) / 100);
      this.note('css-value', 'warning', `Grid track "${token}" was approximated.`);
      out.push('1fr');
    };
    for (const token of splitTop(value, ' ')) {
      const repeat = token.match(/^repeat\(\s*(\d+)\s*,\s*(.+)\)$/);
      if (repeat) for (let i = 0; i < Number(repeat[1]); i++) for (const t of splitTop(repeat[2]!, ' ')) push(t);
      else push(token);
    }
    return out.slice(0, 24);
  }

  /* ------------------------------------------------------------ text */

  fontKey(family: string): string {
    const first = splitTop(family, ',')[0]!.replace(/['"]/g, '').trim();
    for (const [key, stack] of Object.entries(this.theme.fonts)) {
      if (splitTop(stack, ',')[0]!.replace(/['"]/g, '').trim().toLowerCase() === first.toLowerCase()) return key;
    }
    const lower = first.toLowerCase();
    if (lower === 'inter' || lower === 'inter variable' || lower === 'system-ui' || lower === 'sans-serif' || lower === '-apple-system') return 'sans';
    if (lower === 'serif' || lower === 'source serif 4') return 'serif';
    if (lower === 'monospace' || lower === 'ui-monospace') return 'mono';
    const key = lower.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '').slice(0, 32) || 'custom';
    if (!this.theme.fonts[key]) {
      this.theme.fonts[key] = family;
      if (!['georgia', 'arial', 'helvetica', 'helvetica-neue', 'times-new-roman', 'times'].includes(key)) {
        this.note('font', 'warning', `Font "${first}" is not bundled; PDF export will substitute it unless it is installed.`);
      }
    }
    return key;
  }

  textStyle(t: TextProps): TextStyle {
    const style: TextStyle = {
      font: this.fontKey(t.family),
      size: Math.round(t.size * 100) / 100,
      weight: t.weight,
      lineHeight: t.lineHeight === 'normal' ? 'normal' : Math.round(t.lineHeight * 1000) / 1000,
      color: t.color,
      ...(t.tracking ? { tracking: Math.round(t.tracking * 1000) / 1000 } : {}),
      ...(t.transform !== 'none' ? { transform: t.transform } : {}),
      ...(t.align !== 'left' ? { align: t.align } : {}),
      ...(t.italic ? { italic: true } : {}),
    };
    return style;
  }

  inferRole(tag: string, style: TextStyle, text: string, el: Element): TextRole {
    const declared = el.attribs['data-role'];
    if (declared && (textRoles as readonly string[]).includes(declared)) return declared as TextRole;
    const size = style.size ?? 16;
    if (/^h1$/.test(tag)) return size >= 48 ? 'display' : 'title';
    if (/^h2$/.test(tag)) return size >= 30 ? 'title' : 'heading';
    if (/^h[3-6]$/.test(tag)) return size >= 22 ? 'heading' : 'subheading';
    if (tag === 'blockquote') return 'quote';
    if (style.transform === 'uppercase' && size <= 14) return 'label';
    if (size >= 26 && text.length <= 24) return 'stat';
    if (size >= 26) return 'title';
    if (size >= 18 && text.length > 30) return 'lead';
    if (size <= 10.5) return 'small';
    if (size <= 12.5) return 'caption';
    return 'body';
  }

  /** Keep only what differs from the theme's role defaults. */
  overrides(role: TextRole, style: TextStyle): TextStyle {
    const base: TextStyle = { ...this.theme.text.body, ...this.theme.text[role] };
    const defaults: TextStyle = { transform: 'none', align: 'left', italic: false, tracking: 0 };
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(style)) {
      const baseValue = (base as Record<string, unknown>)[key] ?? (defaults as Record<string, unknown>)[key];
      if (value !== baseValue) out[key] = value;
    }
    for (const key of ['transform', 'italic', 'tracking', 'align'] as const) {
      if (base[key] !== undefined && style[key] === undefined && base[key] !== defaults[key]) out[key] = defaults[key];
    }
    return out as TextStyle;
  }

  /** Inline DOM → rich text inline nodes, with marks relative to the block style. */
  inline(nodes: ChildNode[], parent: Info, block: TextProps, marks: RichMark[], out: RichNode[]) {
    for (const node of nodes) {
      if (node instanceof Text) {
        const text = node.data.replace(/[ \t\n\r\f]+/g, ' ');
        if (text) out.push(marks.length ? { type: 'text', text, marks } : { type: 'text', text });
        continue;
      }
      if (!(node instanceof Element)) continue;
      const tag = node.name.toLowerCase();
      if (droppedTags.has(tag)) continue;
      if (tag === 'br') {
        out.push({ type: 'hardBreak' });
        continue;
      }
      if (tag === 'img' || tag === 'svg') {
        this.note('inline-media', 'warning', 'Images inside a line of text were removed; place them as their own element.');
        continue;
      }
      const info = this.info(node, parent);
      if (this.hidden(info)) continue;
      if (node.attribs['data-field']) {
        const name = node.attribs['data-field'];
        if (name === 'page' || name === 'pages' || name === 'title') out.push({ type: 'field', attrs: { name } });
        continue;
      }
      if (tag === 'cite' && node.attribs['data-source-id']) {
        out.push({ type: 'citation', attrs: { sourceId: node.attribs['data-source-id'], version: node.attribs['data-source-version'] ?? '', quote: node.attribs['data-quote'] ?? '', locator: node.attribs['data-locator'] ?? '', label: textOf(node).trim() || 'Source' } });
        continue;
      }
      const next: RichMark[] = [...marks.filter((m) => m.type !== 'textStyle')];
      const t = info.text;
      if (t.weight >= 600 && block.weight < 600 && (tag === 'strong' || tag === 'b')) next.push({ type: 'bold' });
      if (t.italic && !block.italic && !next.some((m) => m.type === 'italic')) next.push({ type: 'italic' });
      if (/underline/.test(t.decoration) || tag === 'u') next.push({ type: 'underline' });
      if (/line-through/.test(t.decoration) || tag === 's' || tag === 'del') next.push({ type: 'strike' });
      if (tag === 'sub') next.push({ type: 'subscript' });
      if (tag === 'sup') next.push({ type: 'superscript' });
      if (tag === 'a' && /^(https?:|mailto:)/.test(node.attribs.href ?? '')) next.push({ type: 'link', attrs: { href: node.attribs.href } });
      const bg = this.fill(info);
      if (typeof bg === 'string' && (tag === 'mark' || info.decl.has('background') || info.decl.has('background-color'))) next.push({ type: 'highlight', attrs: { color: bg } });
      const styleAttrs: Record<string, unknown> = {};
      if (t.color !== block.color) styleAttrs.color = t.color;
      const font = this.fontKey(t.family);
      if (font !== this.fontKey(block.family)) styleAttrs.font = font;
      if (Math.abs(t.size - block.size) > 0.01 && tag !== 'sub' && tag !== 'sup') styleAttrs.size = Math.round(t.size * 100) / 100;
      if (t.weight !== block.weight && !next.some((m) => m.type === 'bold')) styleAttrs.weight = t.weight;
      if (Math.abs(t.tracking - block.tracking) > 0.0005) styleAttrs.tracking = Math.round(t.tracking * 1000) / 1000;
      const inherited = marks.find((m) => m.type === 'textStyle');
      const merged = { ...(inherited?.attrs ?? {}), ...styleAttrs };
      if (Object.keys(merged).length) next.push({ type: 'textStyle', attrs: { color: null, font: null, size: null, weight: null, tracking: null, ...merged } });
      if (info.decl.has('padding') || info.decl.has('border') || info.decl.has('border-radius')) this.note('inline-box', 'info', 'Padding, borders and corners on words inside a sentence were dropped; use a separate element for badges.');
      this.inline(node.children, info, block, next, out);
    }
  }

  /** Build block content for a text node from one element. */
  blocks(info: Info): RichNode[] {
    const tag = info.tag;
    if (tag === 'ul' || tag === 'ol') {
      const items = info.el.children.filter((c): c is Element => c instanceof Element && c.name.toLowerCase() === 'li').map((li) => {
        const liInfo = this.info(li, info);
        const content: RichNode[] = [];
        this.inline(li.children.filter((c) => !(c instanceof Element && ['ul', 'ol'].includes(c.name.toLowerCase()))), liInfo, info.text, [], content);
        const nested = li.children.filter((c): c is Element => c instanceof Element && ['ul', 'ol'].includes(c.name.toLowerCase())).flatMap((list) => this.blocks(this.info(list, liInfo)));
        return { type: 'listItem', content: [paragraph(content), ...nested] };
      });
      return [{ type: tag === 'ul' ? 'bulletList' : 'orderedList', content: items.length ? items : [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }];
    }
    const content: RichNode[] = [];
    this.inline(info.el.children, info, info.text, [], content);
    const para = paragraph(content);
    if (/^h[1-6]$/.test(tag)) return [{ type: 'heading', attrs: { level: Math.min(4, Number(tag[1])) }, ...(para.content ? { content: para.content } : {}) }];
    if (tag === 'blockquote') return [{ type: 'blockquote', content: [para] }];
    return [para];
  }

  /** Block content of a text box written as a container of paragraphs. */
  containerBlocks(info: Info): RichNode[] {
    const out: RichNode[] = [];
    let run: ChildNode[] = [];
    const flush = () => {
      if (run.some((c) => (c instanceof Text ? c.data.trim() : true))) {
        const content: RichNode[] = [];
        this.inline(run, info, info.text, [], content);
        out.push(paragraph(content));
      }
      run = [];
    };
    for (const child of info.el.children) {
      if (child instanceof Text || (child instanceof Element && inlineTags.has(child.name.toLowerCase()))) {
        run.push(child);
        continue;
      }
      flush();
      if (!(child instanceof Element) || droppedTags.has(child.name.toLowerCase())) continue;
      const childInfo = this.info(child, info);
      if (this.hidden(childInfo)) continue;
      if (textBlockTags.has(childInfo.tag)) out.push(...this.blocks(childInfo).map((b) => (b.type === 'paragraph' || b.type === 'heading' ? b : b)));
      else out.push(...this.containerBlocks(childInfo));
    }
    flush();
    return out.length ? out : [{ type: 'paragraph' }];
  }

  textNode(info: Info, parentLayout: Layout | null, blocks: RichNode[]): TextNode {
    const style = this.textStyle(info.text);
    const content: RichText = { type: 'doc', content: blocks };
    const plain = blocks.map(textOfRich).join(' ').trim();
    const role = this.inferRole(info.tag, style, plain, info.el);
    const node: TextNode = { id: this.id('t', info.el), type: 'text', role, style: this.box(info, parentLayout), text: this.overrides(role, style), content };
    // Text boxes are named by their words; only explicit names are kept.
    if (info.el.attribs['data-name']) node.name = info.el.attribs['data-name'].slice(0, 60);
    if (info.el.attribs['data-placeholder']) node.placeholder = info.el.attribs['data-placeholder'].slice(0, 200);
    if ('data-locked' in info.el.attribs) node.locked = true;
    return node;
  }

  /* ------------------------------------------------------------ elements */

  element(el: Element, parent: Info, parentLayout: Layout | null, out: Record<string, PageNode>): string[] {
    const tag = el.name.toLowerCase();
    if (droppedTags.has(tag)) {
      if (tag === 'script') this.note('script', 'warning', 'Scripts were removed; documents never run code.');
      else if (tag !== 'style' && tag !== 'title' && tag !== 'meta' && tag !== 'link' && tag !== 'head') this.note('element', 'info', `<${tag}> elements are not part of documents and were removed.`);
      return [];
    }
    const info = this.info(el, parent);
    if (this.hidden(info)) return [];
    if ('data-page' in el.attribs) return [this.page(info, out)];

    if (tag === 'svg') {
      const { svg, removed } = sanitizeSvg(render(el, { xmlMode: true }));
      if (removed.length) this.note('svg', 'info', `Removed from artwork: ${removed.join(', ')}.`);
      if (!svg) return [];
      const style = this.box(info, parentLayout);
      const w = Number(el.attribs.width), h = Number(el.attribs.height);
      if (style.width === undefined && !style.pin && w) style.width = w;
      if (style.height === undefined && !style.pin && h) style.height = h;
      if (style.pin && style.pin.width === undefined && w) style.pin.width = w;
      if (style.pin && style.pin.height === undefined && h) style.pin.height = h;
      const node: PageNode = { id: this.id('g', el), type: 'graphic', style, svg };
      if (/currentcolor/i.test(svg) && info.text.color) node.tint = info.text.color;
      const name = nameOf(el);
      if (name) node.name = name;
      if ('data-locked' in el.attribs) node.locked = true;
      out[node.id] = node;
      return [node.id];
    }
    if (tag === 'img') {
      const src = el.attribs.src ?? '';
      if (!/^(data:image\/(png|jpeg|webp|gif);base64,|asset:|https:\/\/)/.test(src)) {
        this.note('image', 'warning', 'An image with an unsupported source was removed (use https, an uploaded asset or an embedded image).');
        return [];
      }
      const node: PageNode = { id: this.id('i', el), type: 'image', style: this.box(info, parentLayout), src, alt: el.attribs.alt ?? '', fit: this.value(info.decl, 'object-fit') === 'contain' ? 'contain' : 'cover' };
      if (!node.alt) this.note('image-alt', 'warning', 'An image has no description (alt text).', node.id);
      out[node.id] = node;
      return [node.id];
    }
    if (tag === 'hr') {
      const style = this.box(info, parentLayout);
      const node: PageNode = { id: this.id('s', el), type: 'shape', shape: 'line', style: { ...style, border: style.border ?? { width: 1, color: '$line' } } };
      if (node.style.border) node.style.border = { ...node.style.border, sides: ['top'] };
      out[node.id] = node;
      return [node.id];
    }
    if (tag === 'table') return this.table(info, parentLayout, out);
    const classes = (el.attribs.class ?? '').split(/\s+/);
    const roleAttr = el.attribs['data-role'];
    if (classes.includes('dfp-graphic')) {
      const svgEl = el.children.find((c): c is Element => c instanceof Element && c.name.toLowerCase() === 'svg');
      const { svg } = svgEl ? sanitizeSvg(render(svgEl, { xmlMode: true })) : { svg: '' };
      if (!svg) return [];
      const node: PageNode = { id: this.id('g', el), type: 'graphic', style: this.box(info, parentLayout), svg };
      const tint = el.attribs['data-tint'];
      if (tint && /^(\$[a-z][a-z0-9-]{0,31}|#[0-9a-f]{6}([0-9a-f]{2})?)$/.test(tint)) node.tint = tint;
      const name = el.attribs['data-name'];
      if (name) node.name = name.slice(0, 60);
      if ('data-locked' in el.attribs) node.locked = true;
      out[node.id] = node;
      return [node.id];
    }
    if (classes.includes('dfp-text') || (roleAttr && (textRoles as readonly string[]).includes(roleAttr))) {
      const node = this.textNode(info, parentLayout, this.containerBlocks(info));
      if (node.text.paragraphGap === undefined) {
        const gap = parseLength(info.decl.get('--pgap') ?? '', { fontSize: info.text.size });
        const base = this.theme.text[node.role]?.paragraphGap ?? this.theme.text.body?.paragraphGap;
        if (gap !== null && gap !== base) node.text.paragraphGap = gap;
      }
      out[node.id] = node;
      return [node.id];
    }

    const children = el.children.filter((c) => !(c instanceof Text && !c.data.trim()) && !(c instanceof Element && droppedTags.has(c.name.toLowerCase()) && c.name.toLowerCase() !== 'script'));
    const allInline = children.every((c) => this.isInlineLevel(c, info));
    const isContainerish = /flex|grid/.test(info.display);
    if (textBlockTags.has(tag) || (allInline && !isContainerish && children.length > 0)) {
      if (!children.length && !info.el.attribs['data-placeholder']) return [];
      const node = this.textNode(info, parentLayout, this.blocks(info));
      out[node.id] = node;
      return [node.id];
    }
    // Empty decorative boxes (rules, dots, bars) are shapes.
    if (!children.length) {
      const style = this.box(info, parentLayout);
      if (!style.fill && !style.border && style.height === undefined && style.minHeight === undefined && !style.pin) return [];
      const declaredShape = el.attribs['data-shape'];
      const shape = declaredShape === 'ellipse' || declaredShape === 'line' || declaredShape === 'rect' ? declaredShape : style.radius && style.radius >= 999 ? 'ellipse' : 'rect';
      const node: PageNode = { id: this.id('s', el), type: 'shape', shape, style };
      const name = nameOf(el);
      if (name) node.name = name;
      if ('data-locked' in el.attribs) node.locked = true;
      out[node.id] = node;
      return [node.id];
    }
    return [this.frame(info, parentLayout, out)];
  }

  /** A page: its screen presentation (size, shadow, outer margin) is not page content. */
  page(info: Info, out: Record<string, PageNode>): string {
    const id = this.frame(info, null, out, 'page');
    const page = out[id] as FrameNode;
    const { margin: _m, shadow: _s, width: _w, height: _h, minHeight: _mh, maxWidth: _mw, alignSelf: _a, radius: _r, ...style } = page.style;
    page.style = style;
    for (const childId of page.children) {
      const child = out[childId]!;
      const name = child.name?.toLowerCase() ?? '';
      if (child.type === 'frame' && !child.role && /(^|\s)(header|masthead|running head)/.test(name)) child.role = 'header';
      if (child.type === 'frame' && !child.role && /(^|\s)(footer|running foot)/.test(name)) child.role = 'footer';
    }
    return id;
  }

  frame(info: Info, parentLayout: Layout | null, out: Record<string, PageNode>, role?: FrameNode['role']): string {
    const layout = this.layout(info);
    const node: FrameNode = { id: this.id(role === 'page' ? 'p' : 'f', info.el), type: 'frame', layout, style: this.box(info, parentLayout), children: [] };
    const declaredRole = info.el.attribs['data-role'];
    const tag = info.tag;
    if (role) node.role = role;
    else if (declaredRole && ['header', 'footer', 'section', 'card', 'group'].includes(declaredRole)) node.role = declaredRole as FrameNode['role'];
    else if (tag === 'header' || tag === 'footer') node.role = tag;
    else if (tag === 'section' || tag === 'article') node.role = 'section';
    const name = nameOf(info.el);
    if (name) node.name = name;
    if ('data-locked' in info.el.attribs) node.locked = true;
    node.children = this.children(info, layout, out);
    // Block flow collapses adjacent margins; flex and grid containers never do.
    if (layout.type === 'stack' && layout.direction === 'vertical' && !/flex|grid/.test(info.display)) this.collapse(node, out);
    out[node.id] = node;
    return node.id;
  }

  children(info: Info, layout: Layout, out: Record<string, PageNode>): string[] {
    const ids: string[] = [];
    let run: ChildNode[] = [];
    const flush = () => {
      const meaningful = run.some((c) => (c instanceof Text ? c.data.trim() : true));
      if (meaningful) {
        const content: RichNode[] = [];
        this.inline(run, info, info.text, [], content);
        trimRuns(content);
        if (content.length) {
          const style = this.textStyle(info.text);
          const plain = content.map(textOfRich).join('');
          const role = this.inferRole('p', style, plain, info.el);
          const node: TextNode = { id: this.id('t'), type: 'text', role, style: {}, text: this.overrides(role, style), content: { type: 'doc', content: [paragraph(content)] } };
          out[node.id] = node;
          ids.push(node.id);
        }
      }
      run = [];
    };
    for (const child of info.el.children) {
      if (this.isInlineLevel(child, info)) {
        run.push(child);
        continue;
      }
      flush();
      if (child instanceof Element) ids.push(...this.element(child, info, layout, out));
    }
    flush();
    return layout.type === 'stack' && layout.direction === 'vertical' ? this.mergeText(ids, out, layout.gap) : ids;
  }

  /** Adjacent plain paragraphs with the same look become one editable text box. */
  mergeText(ids: string[], out: Record<string, PageNode>, stackGap: number): string[] {
    const result: string[] = [];
    const mergeable = (n: PageNode | undefined): n is TextNode =>
      !!n && n.type === 'text' && ['body', 'lead', 'caption', 'small', 'quote'].includes(n.role) && Object.keys(n.style).every((k) => k === 'margin') && !n.name && !n.locked;
    for (const id of ids) {
      const node = out[id];
      const prev = out[result[result.length - 1] ?? ''];
      if (mergeable(prev) && mergeable(node) && prev.role === node.role && JSON.stringify({ ...prev.text, paragraphGap: 0 }) === JSON.stringify({ ...node.text, paragraphGap: 0 })) {
        const gap = stackGap + (prev.style.margin?.[2] ?? 0) + (node.style.margin?.[0] ?? 0);
        const blocksBefore = prev.content.content?.length ?? 0;
        if (blocksBefore === 1 || prev.text.paragraphGap === gap) {
          prev.content = { type: 'doc', content: [...(prev.content.content ?? []), ...(node.content.content ?? [])] };
          prev.text = { ...prev.text, paragraphGap: gap };
          const margin: [number, number, number, number] = [prev.style.margin?.[0] ?? 0, 0, node.style.margin?.[2] ?? 0, 0];
          prev.style = margin.some((v) => v) ? { ...prev.style, margin } : withoutKey(prev.style, 'margin');
          delete out[id];
          this.ids.delete(id);
          continue;
        }
      }
      result.push(id);
    }
    return result;
  }

  /** Emulate block margin collapsing, then turn uniform spacing into a stack gap. */
  collapse(frame: FrameNode, out: Record<string, PageNode>) {
    const flow = frame.children.map((id) => out[id]!).filter((n) => !n.style.pin);
    for (let i = 1; i < flow.length; i++) {
      const prev = flow[i - 1]!, next = flow[i]!;
      const a = prev.style.margin?.[2] ?? 0, b = next.style.margin?.[0] ?? 0;
      if (a >= 0 && b >= 0 && (a || b)) {
        prev.style = { ...prev.style, margin: [prev.style.margin?.[0] ?? 0, prev.style.margin?.[1] ?? 0, Math.max(a, b), prev.style.margin?.[3] ?? 0] };
        next.style = { ...next.style, margin: [0, next.style.margin?.[1] ?? 0, next.style.margin?.[2] ?? 0, next.style.margin?.[3] ?? 0] };
      }
    }
    // Leading/trailing margins inside a padded frame behave like padding; keep them as margins.
    if (frame.layout.type !== 'stack' || frame.layout.gap !== 0 || flow.length < 2) return cleanMargins(flow);
    const gaps = flow.slice(0, -1).map((n) => n.style.margin?.[2] ?? 0);
    const uniform = gaps.every((g) => g === gaps[0]) && gaps[0]! > 0;
    const sideMargins = flow.some((n, i) => (n.style.margin?.[1] ?? 0) || (n.style.margin?.[3] ?? 0) || (i > 0 && (n.style.margin?.[0] ?? 0)));
    if (uniform && !sideMargins) {
      frame.layout = { ...frame.layout, gap: gaps[0]! };
      flow.forEach((n, i) => {
        const m = n.style.margin;
        if (!m) return;
        const next: [number, number, number, number] = [i === 0 ? m[0] : 0, 0, i === flow.length - 1 ? m[2] : 0, 0];
        n.style = next.some((v) => v) ? { ...n.style, margin: next } : withoutKey(n.style, 'margin');
      });
    }
    cleanMargins(flow);
  }

  table(info: Info, parentLayout: Layout | null, out: Record<string, PageNode>): string[] {
    const rows: Element[] = [];
    const collect = (nodes: ChildNode[]) => nodes.forEach((n) => {
      if (!(n instanceof Element)) return;
      const t = n.name.toLowerCase();
      if (t === 'tr') rows.push(n);
      else if (['thead', 'tbody', 'tfoot'].includes(t)) collect(n.children);
    });
    collect(info.el.children);
    const columns = Math.max(1, ...rows.map((r) => r.children.filter((c) => c instanceof Element && /^t[dh]$/i.test(c.name)).length));
    const frame: FrameNode = { id: this.id('f', info.el), type: 'frame', name: nameOf(info.el) ?? 'Table', layout: { type: 'grid', columns: Array(columns).fill('1fr'), gap: 0 }, style: this.box(info, parentLayout), children: [] };
    const layout = frame.layout;
    for (const row of rows) {
      const rowInfo = this.info(row, info);
      for (const cell of row.children.filter((c): c is Element => c instanceof Element && /^t[dh]$/i.test(c.name))) {
        const cellInfo = this.info(cell, rowInfo);
        const node = this.textNode(cellInfo, layout, this.blocks(cellInfo));
        if (!node.style.padding) node.style.padding = [6, 8, 6, 8];
        if (!node.style.border) node.style.border = { width: 1, color: '$line', sides: ['bottom'] };
        out[node.id] = node;
        frame.children.push(node.id);
      }
    }
    this.note('table', 'info', 'Tables became grids of text cells.');
    out[frame.id] = frame;
    return [frame.id];
  }
}

/* -------------------------------------------------------------- helpers */



function expandShorthands(decl: Map<string, string>) {
  for (const prop of ['margin', 'padding'] as const) {
    const value = decl.get(prop);
    if (value === undefined) continue;
    const parts = splitTop(value, ' ');
    const [t, r = t, b = t, l = r] = parts;
    const values = { top: t!, right: r!, bottom: b!, left: l! };
    for (const side of ['top', 'right', 'bottom', 'left'] as const) if (!decl.has(`${prop}-${side}`) || order(decl, prop, `${prop}-${side}`)) decl.set(`${prop}-${side}`, values[side]);
    decl.delete(prop);
  }
  if (decl.has('border')) {
    const value = decl.get('border')!;
    for (const side of ['top', 'right', 'bottom', 'left']) if (!decl.has(`border-${side}`) || order(decl, 'border', `border-${side}`)) decl.set(`border-${side}`, value);
    decl.delete('border');
  }
  const color = decl.get('border-color'), width = decl.get('border-width'), style = decl.get('border-style');
  if (color || width || style) {
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const current = decl.get(`border-${side}`);
      if (!current && !style) continue;
      const tokens = current ? splitTop(current, ' ') : [];
      decl.set(`border-${side}`, [width ?? tokens.find((t) => /\d/.test(t) && !t.startsWith('#') && !t.startsWith('rgb')) ?? '1px', style ?? tokens.find((t) => /^(solid|dashed|dotted|none)$/.test(t)) ?? 'solid', color ?? tokens.find((t) => t.startsWith('#') || t.startsWith('rgb') || t.startsWith('var(')) ?? 'currentcolor'].join(' '));
    }
  }
  const inset = decl.get('inset');
  if (inset) {
    const [t, r = t, b = t, l = r] = splitTop(inset, ' ');
    for (const [side, v] of Object.entries({ top: t, right: r, bottom: b, left: l })) if (!decl.has(side)) decl.set(side, v!);
  }
  const font = decl.get('font');
  if (font) {
    const m = font.match(/^(?:(italic|oblique|normal)\s+)?(?:(\d{3}|bold|normal)\s+)?([\d.]+(?:px|pt|em|rem|%))(?:\/([\d.]+(?:px|%|em)?))?\s+(.+)$/);
    if (m) {
      if (m[1]) decl.set('font-style', m[1]);
      if (m[2]) decl.set('font-weight', m[2]);
      decl.set('font-size', m[3]!);
      if (m[4]) decl.set('line-height', m[4]);
      decl.set('font-family', m[5]!);
    }
    decl.delete('font');
  }
}

/** Map insertion order tells which declaration came later; Map preserves first-set order. */
function order(decl: Map<string, string>, shorthand: string, longhand: string) {
  const keys = [...decl.keys()];
  return keys.indexOf(shorthand) > keys.indexOf(longhand);
}

function paragraph(content: RichNode[]): RichNode {
  trimRuns(content);
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' };
}

/** HTML whitespace rules: collapse, then trim at line starts and ends. */
function trimRuns(content: RichNode[]) {
  for (let i = 0; i < content.length; i++) {
    const node = content[i]!;
    if (node.type !== 'text') continue;
    const prev = content[i - 1];
    if ((!prev || prev.type === 'hardBreak' || (prev.type === 'text' && prev.text!.endsWith(' '))) && node.text!.startsWith(' ')) node.text = node.text!.slice(1);
  }
  for (let i = content.length - 1; i >= 0; i--) {
    const node = content[i]!;
    const next = content[i + 1];
    if (node.type === 'text' && (!next || next.type === 'hardBreak') && node.text!.endsWith(' ')) node.text = node.text!.slice(0, -1);
  }
  for (let i = content.length - 1; i >= 0; i--) if (content[i]!.type === 'text' && !content[i]!.text) content.splice(i, 1);
}

function textOf(el: Element): string {
  return el.children.map((c) => (c instanceof Text ? c.data : c instanceof Element ? textOf(c) : '')).join('');
}
function textOfRich(node: RichNode): string {
  return node.text ?? (node.content ?? []).map(textOfRich).join('');
}

function nameOf(el: Element): string | undefined {
  const declared = el.attribs['data-name'];
  if (declared) return declared.slice(0, 60);
  const cls = (el.attribs.class ?? '').split(/\s+/).find((c) => c && !/^(dfp-|t-)/.test(c));
  if (!cls) return undefined;
  const words = cls.replace(/[-_]+/g, ' ').trim();
  return words ? (words[0]!.toUpperCase() + words.slice(1)).slice(0, 60) : undefined;
}

function withoutKey<T extends object, K extends keyof T>(obj: T, key: K): Omit<T, K> {
  const copy = { ...obj };
  delete copy[key];
  return copy;
}

function cleanMargins(nodes: PageNode[]) {
  for (const n of nodes) if (n.style.margin && n.style.margin.every((v) => v === 0)) n.style = withoutKey(n.style, 'margin');
}

function findAll(nodes: ChildNode[], test: (el: Element) => boolean, stopInside = true): Element[] {
  const out: Element[] = [];
  const visit = (list: ChildNode[]) => {
    for (const node of list) {
      if (!(node instanceof Element)) continue;
      if (test(node)) {
        out.push(node);
        if (stopInside) continue;
      }
      visit(node.children);
    }
  };
  visit(nodes);
  return out;
}

const isPageElement = (el: Element) => 'data-page' in el.attribs || /(^|\s)(page|sheet)(\s|$)/.test(el.attribs.class ?? '');

/* ------------------------------------------------------------- entry points */

/** Compile a full HTML document into a page document. */
export function compileHtml(html: string, options: CompileOptions = {}): CompileResult {
  const dom = parseDocument(html, { lowerCaseAttributeNames: true, recognizeSelfClosing: true });
  const c = new Compiler(options);
  c.loadStyles(dom.children);
  const htmlEl = findAll(dom.children, (el) => el.name.toLowerCase() === 'html')[0];
  const body = findAll(dom.children, (el) => el.name.toLowerCase() === 'body')[0];
  const rootChildren = body ? body.children : dom.children;

  const htmlInfo = htmlEl ? c.info(htmlEl, null) : null;
  const rootFont = htmlInfo?.text.size;
  if (rootFont) c.rootFont = rootFont;
  const bodyInfo = body ? c.info(body, htmlInfo) : htmlInfo ?? c.info(new Element('body', {}), null);

  // Page size and mode.
  const sizeAttr = (htmlEl?.attribs['data-size'] ?? body?.attribs['data-size'] ?? '').match(/^(\d+)x(\d+)$/);
  const pageEls = findAll(rootChildren, isPageElement);
  let size: { width: number; height: number } | undefined = options.size ?? (sizeAttr ? { width: Number(sizeAttr[1]), height: Number(sizeAttr[2]) } : undefined);
  if (!size && pageEls[0]) {
    const probe = c.info(pageEls[0], bodyInfo);
    const w = parseLength(c.value(probe.decl, 'width') ?? '', { fontSize: 16 }), h = parseLength(c.value(probe.decl, 'height') ?? c.value(probe.decl, 'min-height') ?? '', { fontSize: 16 });
    if (w && h) size = { width: Math.round(w), height: Math.round(h) };
  }
  size ??= PAGE_SIZES.letter;
  c.pageWidth = size.width;
  const modeAttr = htmlEl?.attribs['data-mode'] ?? body?.attribs['data-mode'];
  const mode: DocMode = options.mode ?? (modeAttr === 'slides' || modeAttr === 'report' ? modeAttr : size.width / size.height > 1.6 ? 'slides' : 'report');

  const nodes: Record<string, PageNode> = {};
  const pages: string[] = [];
  const pageFrame = (info: Info) => pages.push(c.page(info, nodes));
  if (pageEls.length) {
    for (const el of pageEls) pageFrame(c.info(el, bodyInfo));
  } else {
    const wrapper = new Element('section', { 'data-page': '', ...(body?.attribs ?? {}) }, rootChildren as ChildNode[]);
    const info = c.info(wrapper, htmlInfo);
    info.decl = new Map([...bodyInfo.decl]);
    pageFrame(info);
    c.note('pages', 'info', 'No page markers were found, so the content became one page.');
  }

  const titleEl = findAll(dom.children, (el) => el.name.toLowerCase() === 'title')[0];
  const firstHeading = Object.values(nodes).find((n): n is TextNode => n.type === 'text' && (n.role === 'display' || n.role === 'title'));
  const title = options.title ?? htmlEl?.attribs['data-title'] ?? (titleEl ? textOf(titleEl).trim() : '') ?? '';
  const revs: Record<string, number> = {};
  for (const id of Object.keys(nodes)) revs[id] = 0;
  const doc: PageDoc = {
    format: ENGINE,
    version: FORMAT_VERSION,
    id: options.documentId ?? `doc-${Math.random().toString(36).slice(2, 10)}`,
    title: title || (firstHeading ? textOfRich(firstHeading.content).slice(0, 120) : 'Untitled'),
    mode,
    size,
    theme: c.theme,
    pages,
    nodes,
    revs,
    revision: 0,
  };
  return { doc, diagnostics: c.list() };
}

/**
 * Compile an HTML fragment (a region the agent rewrote) into nodes.
 * Existing `data-id`s are kept so the result can be diffed against the document.
 */
export function compileFragment(html: string, context: { theme: Theme; parentLayout: Layout | null; pageWidth: number; reservedIds?: ReadonlySet<string>; idPrefix?: string }): FragmentResult {
  const dom = parseDocument(html, { lowerCaseAttributeNames: true, recognizeSelfClosing: true });
  const c = new Compiler({ theme: context.theme, ...(context.reservedIds ? { reservedIds: context.reservedIds } : {}), ...(context.idPrefix !== undefined ? { idPrefix: context.idPrefix } : {}) });
  c.pageWidth = context.pageWidth;
  c.loadStyles(dom.children);
  const nodes: Record<string, PageNode> = {};
  const holder = new Element('div', {}, dom.children.filter((n) => !(n instanceof Element && n.name.toLowerCase() === 'style')) as ChildNode[]);
  const base = c.inheritText(new Map(), null, 'div');
  const root: Info = { el: holder, tag: 'div', decl: new Map(), text: { ...base, family: context.theme.fonts.sans ?? 'sans-serif', color: '$ink' }, display: context.parentLayout?.type === 'grid' ? 'grid' : 'flex', parent: null, blockified: false };
  const layout = context.parentLayout ?? { type: 'stack', direction: 'vertical', gap: 0 } as Layout;
  const roots = c.children(root, layout, nodes);
  return { roots, nodes, theme: c.theme, diagnostics: c.list() };
}
