import { escapeHtml, richTextToHtml, type FieldName } from '@da-editor/rich-text';
import { BASE_CSS, cssText, nodeCss, parentLayout, textCss, boxCss, themeVars } from './css';
import { textRoles, type PageDoc, type PageNode, type Theme } from './model';
import { sanitizeSvg } from './svg';
import { parentOf, PAGES } from './tree';

export type RenderOptions = {
  /** Resolve `asset:` image references to URLs. */
  asset?: (src: string) => string;
  /** Page numbers for fields; defaults to the page's position. */
  pageNumber?: (pageId: string) => number;
};

/** Theme roles as classes, so authoring HTML stays compact and renders correctly anywhere. */
export function themeCss(theme: Theme, scope = '.dfp-doc', roles: readonly string[] = textRoles) {
  const vars = cssText(themeVars(theme));
  const rules = roles
    .filter((role) => theme.text[role as keyof Theme['text']])
    .map((role) => `${scope} .t-${role}{${cssText(textCss({ ...theme.text.body, ...theme.text[role as keyof Theme['text']] }))}}`);
  return `${scope}{${vars}}\n${rules.join('\n')}`;
}

function attrs(node: PageNode, extra: Record<string, string | undefined> = {}) {
  const all: Record<string, string | undefined> = {
    'data-id': node.id,
    'data-name': node.name,
    'data-locked': node.locked ? '' : undefined,
    ...extra,
  };
  return Object.entries(all)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escapeHtml(v!)}"`))
    .join('');
}

/** Inline CSS for a node. Text nodes carry only their overrides; role styles come from classes. */
function inlineCss(doc: PageDoc, node: PageNode, isPage: boolean) {
  if (node.type !== 'text') return cssText(nodeCss(doc, node, parentLayout(doc, parentOf(doc, node.id) ?? null), isPage));
  const parent = parentLayout(doc, parentOf(doc, node.id) ?? null);
  const overrides = textCss(node.text);
  if (node.text.paragraphGap === undefined) delete overrides['--pgap'];
  return cssText({ ...boxCss(node.style, parent), ...overrides });
}

export function renderNodeHtml(doc: PageDoc, id: string, options: RenderOptions = {}, pageNo = 1): string {
  const node = doc.nodes[id];
  if (!node) return '';
  const isPage = parentOf(doc, id) === PAGES;
  const style = inlineCss(doc, node, isPage);
  const s = style ? ` style="${escapeHtml(style)}"` : '';
  switch (node.type) {
    case 'frame': {
      const inner = node.children.map((child) => renderNodeHtml(doc, child, options, pageNo)).join('');
      const tag = isPage ? 'section' : node.role === 'header' ? 'header' : node.role === 'footer' ? 'footer' : 'div';
      const cls = isPage ? 'dfp-page' : 'dfp-frame';
      return `<${tag} class="${cls}"${attrs(node, { 'data-page': isPage ? '' : undefined, 'data-role': isPage ? undefined : node.role })}${s}>${inner}</${tag}>`;
    }
    case 'text': {
      const html = richTextToHtml(node.content, {
        authoring: true,
        field: (name: FieldName) => (name === 'page' ? String(pageNo).padStart(2, '0') : name === 'pages' ? String(doc.pages.length).padStart(2, '0') : doc.title),
      });
      return `<div class="dfp-text t-${node.role}"${attrs(node, { 'data-role': node.role, 'data-placeholder': node.placeholder })}${s}>${html}</div>`;
    }
    case 'image': {
      const src = node.src.startsWith('asset:') ? (options.asset?.(node.src) ?? '') : node.src;
      const fit = node.fit === 'contain' ? 'object-fit:contain;' : '';
      return `<img class="dfp-image"${attrs(node)} src="${escapeHtml(src)}" alt="${escapeHtml(node.alt)}" style="${escapeHtml(fit + style)}">`;
    }
    case 'shape':
      return `<div class="dfp-shape"${attrs(node, { 'data-shape': node.shape })}${s}></div>`;
    case 'graphic':
      return `<div class="dfp-graphic"${attrs(node, { 'data-tint': node.tint })}${s}>${sanitizeSvg(node.svg).svg}</div>`;
  }
}

/** A standalone HTML document: authoring markup, theme classes, base rules and print setup. */
export function renderDocumentHtml(doc: PageDoc, options: RenderOptions & { pages?: string[]; fontCss?: string; screen?: boolean } = {}) {
  const pages = options.pages ?? doc.pages;
  const { width, height } = doc.size;
  const body = pages.map((page) => renderNodeHtml(doc, page, options, (options.pageNumber?.(page) ?? doc.pages.indexOf(page) + 1))).join('\n');
  const screen = options.screen
    ? `body{background:#e9e9e4;padding:24px 0}.dfp-doc{display:flex;flex-direction:column;align-items:center;gap:24px}.dfp-page{box-shadow:0 2px 16px rgba(0,0,0,.12)}`
    : '';
  return `<!doctype html>
<html lang="en" data-mode="${doc.mode}" data-size="${width}x${height}" data-title="${escapeHtml(doc.title)}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(doc.title)}</title>
<style>
${options.fontCss ?? ''}
@page{size:${width / 96}in ${height / 96}in;margin:0}
html,body{margin:0;padding:0}
${BASE_CSS}
${themeCss(doc.theme)}
.dfp-page{break-after:page;page-break-after:always}
.dfp-page:last-child{break-after:auto;page-break-after:auto}
@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
${screen}
</style>
</head>
<body>
<main class="dfp-doc">
${body}
</main>
</body>
</html>`;
}
