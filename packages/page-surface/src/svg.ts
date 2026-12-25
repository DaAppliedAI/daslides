import { SVG_ATTRIBUTES, SVG_TAGS, SVG_UNSAFE_VALUE } from '@da-editor/page-engine';

/** Browser-side artwork sanitizer (same policy as the engine's), so the editor ships no HTML parser. */
export function sanitizeSvgInBrowser(markup: string): string {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.nodeName.toLowerCase() !== 'svg' || parsed.querySelector('parsererror')) return '';
  const clean = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (!SVG_TAGS.has(child.nodeName.toLowerCase())) child.remove();
      else clean(child);
    }
    for (const attr of Array.from(el.attributes)) {
      if (!SVG_ATTRIBUTES.has(attr.name.toLowerCase()) || SVG_UNSAFE_VALUE.test(attr.value)) el.removeAttribute(attr.name);
    }
    for (const node of Array.from(el.childNodes)) if (node.nodeType === Node.TEXT_NODE && !['title', 'desc'].includes(el.nodeName.toLowerCase())) node.remove();
  };
  clean(root);
  root.setAttribute('aria-hidden', 'true');
  return new XMLSerializer().serializeToString(root);
}
