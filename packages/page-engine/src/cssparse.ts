/** A deliberately small CSS reader for the authoring subset: simple selectors, no combinators. */

export type SimpleSelector = { tag?: string; id?: string; classes: string[]; attrs: Array<[string, string | null]>; root?: boolean };
export type Declaration = { prop: string; value: string; important: boolean };
export type Rule = { selector: SimpleSelector; specificity: number; order: number; decls: Declaration[] };
export type Stylesheet = { rules: Rule[]; vars: Map<string, string>; skippedSelectors: string[]; skippedAtRules: string[] };

export function stripComments(css: string) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Split at a separator outside parentheses and quotes. */
export function splitTop(value: string, separator: string | RegExp): string[] {
  const out: string[] = [];
  let depth = 0, quote = '', current = '';
  for (const ch of value) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && (typeof separator === 'string' ? ch === separator : separator.test(ch))) {
      if (current.trim()) out.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

export function parseDeclarations(block: string): Declaration[] {
  return splitTop(block, ';').flatMap((part) => {
    const colon = part.indexOf(':');
    if (colon < 1) return [];
    const prop = part.slice(0, colon).trim().toLowerCase();
    let value = part.slice(colon + 1).trim();
    const important = /!important\s*$/i.test(value);
    if (important) value = value.replace(/!important\s*$/i, '').trim();
    return value ? [{ prop, value, important }] : [];
  });
}

function parseSelector(text: string): SimpleSelector | null {
  const s = text.trim();
  if (!s || /[\s>+~]/.test(s)) return null;
  if (s === ':root') return { classes: [], attrs: [], root: true };
  if (/:/.test(s)) return null;
  const selector: SimpleSelector = { classes: [], attrs: [] };
  const re = /^(\*|[a-zA-Z][\w-]*)|\.([\w-]+)|#([\w-]+)|\[([\w-]+)(?:=(["']?)([^\]"']*)\5)?\]/g;
  let consumed = 0;
  for (const m of s.matchAll(re)) {
    if (m.index !== consumed) return null;
    consumed += m[0].length;
    if (m[1]) selector.tag = m[1] === '*' ? undefined : m[1].toLowerCase();
    else if (m[2]) selector.classes.push(m[2]);
    else if (m[3]) selector.id = m[3];
    else if (m[4]) selector.attrs.push([m[4].toLowerCase(), m[6] ?? null]);
  }
  return consumed === s.length ? selector : null;
}

function specificity(sel: SimpleSelector) {
  return (sel.id ? 100 : 0) + (sel.classes.length + sel.attrs.length) * 10 + (sel.tag || sel.root ? 1 : 0);
}

let ruleOrder = 0;

export function parseStylesheet(cssText: string): Stylesheet {
  const css = stripComments(cssText);
  const sheet: Stylesheet = { rules: [], vars: new Map(), skippedSelectors: [], skippedAtRules: [] };
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const prelude = css.slice(i, open).trim();
    // Find the matching close brace (at-rules may nest).
    let depth = 1, j = open + 1;
    for (; j < css.length && depth; j++) {
      if (css[j] === '{') depth++;
      else if (css[j] === '}') depth--;
    }
    const body = css.slice(open + 1, j - 1);
    i = j;
    if (prelude.startsWith('@')) {
      const name = prelude.split(/\s/)[0]!.toLowerCase();
      // Screen-only media queries describe the on-screen preview, not the document.
      if (name === '@media' && /\bscreen\b/.test(prelude) && !/print/.test(prelude)) {
        sheet.skippedAtRules.push(prelude);
        continue;
      }
      if (name === '@media' && /\bprint\b/.test(prelude)) {
        sheet.skippedAtRules.push(prelude);
        continue;
      }
      sheet.skippedAtRules.push(name);
      continue;
    }
    const decls = parseDeclarations(body);
    for (const part of splitTop(prelude, ',')) {
      const selector = parseSelector(part);
      if (!selector) {
        sheet.skippedSelectors.push(part.trim());
        continue;
      }
      const vars = decls.filter((d) => d.prop.startsWith('--'));
      if (selector.root || selector.tag === 'html' || selector.tag === 'body') for (const v of vars) sheet.vars.set(v.prop, v.value);
      sheet.rules.push({ selector, specificity: specificity(selector), order: ruleOrder++, decls: decls.filter((d) => !d.prop.startsWith('--')) });
    }
  }
  return sheet;
}

export type MatchTarget = { tag: string; id?: string; classes: string[]; attrs: Record<string, string>; isRoot: boolean };

export function matches(sel: SimpleSelector, el: MatchTarget) {
  if (sel.root) return el.isRoot;
  if (sel.tag && sel.tag !== el.tag) return false;
  if (sel.id && sel.id !== el.id) return false;
  for (const c of sel.classes) if (!el.classes.includes(c)) return false;
  for (const [name, value] of sel.attrs) {
    if (!(name in el.attrs)) return false;
    if (value !== null && el.attrs[name] !== value) return false;
  }
  return true;
}

/* ----------------------------------------------------------------- values */

const named: Record<string, string> = {
  white: '#ffffff', black: '#000000', red: '#ff0000', green: '#008000', blue: '#0000ff', gray: '#808080', grey: '#808080',
  silver: '#c0c0c0', navy: '#000080', teal: '#008080', orange: '#ffa500', purple: '#800080', yellow: '#ffff00', maroon: '#800000',
  olive: '#808000', lime: '#00ff00', aqua: '#00ffff', fuchsia: '#ff00ff', whitesmoke: '#f5f5f5', gainsboro: '#dcdcdc', lightgray: '#d3d3d3',
  lightgrey: '#d3d3d3', darkgray: '#a9a9a9', dimgray: '#696969', ivory: '#fffff0', beige: '#f5f5dc', crimson: '#dc143c', tomato: '#ff6347',
  coral: '#ff7f50', salmon: '#fa8072', gold: '#ffd700', indigo: '#4b0082', slategray: '#708090', steelblue: '#4682b4', royalblue: '#4169e1',
  dodgerblue: '#1e90ff', seagreen: '#2e8b57', forestgreen: '#228b22', darkgreen: '#006400', tan: '#d2b48c', khaki: '#f0e68c',
};
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/** Normalized `#rrggbb[aa]`, `transparent`, or null. */
export function parseColor(input: string): string | null {
  const value = input.trim().toLowerCase();
  if (value === 'transparent') return 'transparent';
  if (named[value]) return named[value]!;
  const hex = value.match(/^#([0-9a-f]{3,8})$/);
  if (hex) {
    const h = hex[1]!;
    if (h.length === 3 || h.length === 4) return `#${[...h].map((c) => c + c).join('')}`.replace(/^(#[0-9a-f]{6})ff$/, '$1');
    if (h.length === 6) return `#${h}`;
    if (h.length === 8) return h.endsWith('ff') ? `#${h.slice(0, 6)}` : `#${h}`;
    return null;
  }
  const fn = value.match(/^rgba?\((.+)\)$/);
  if (fn) {
    const parts = fn[1]!.split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return null;
    const channel = (p: string) => (p.endsWith('%') ? (parseFloat(p) * 255) / 100 : parseFloat(p));
    const [r, g, b] = parts.slice(0, 3).map(channel) as [number, number, number];
    const alpha = parts[3] !== undefined ? (parts[3].endsWith('%') ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
    if ([r, g, b, alpha].some((n) => Number.isNaN(n))) return null;
    if (alpha <= 0) return 'transparent';
    return `#${hex2(r)}${hex2(g)}${hex2(b)}${alpha < 1 ? hex2(alpha * 255) : ''}`;
  }
  return null;
}

export type LengthContext = { fontSize: number; rootFontSize?: number; percentOf?: number };

/** px number, or null when not a supported absolute/relative length. */
export function parseLength(input: string, ctx: LengthContext): number | null {
  const value = input.trim().toLowerCase();
  if (value === '0') return 0;
  const m = value.match(/^(-?\d*\.?\d+)(px|pt|em|rem|%|in|cm|mm)?$/);
  if (!m) return null;
  const n = parseFloat(m[1]!);
  switch (m[2]) {
    case 'px': return n;
    case 'pt': return (n * 4) / 3;
    case 'in': return n * 96;
    case 'cm': return (n * 96) / 2.54;
    case 'mm': return (n * 96) / 25.4;
    case 'em': return n * ctx.fontSize;
    case 'rem': return n * (ctx.rootFontSize ?? 16);
    case '%': return ctx.percentOf !== undefined ? (n / 100) * ctx.percentOf : null;
    case undefined: return n === 0 ? 0 : null;
    default: return null;
  }
}

/** Replace var(--x[, fallback]) using the given variables. */
export function resolveVars(value: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 8 || !value.includes('var(')) return value;
  return resolveVars(
    value.replace(/var\(\s*(--[\w-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g, (_, name: string, fallback?: string) => vars.get(name) ?? fallback?.trim() ?? ''),
    vars,
    depth + 1,
  );
}
