import { parseDocument } from 'htmlparser2';
import render from 'dom-serializer';
import { Element, type ChildNode } from 'domhandler';

import { SVG_ATTRIBUTES as attributes, SVG_TAGS as tags, SVG_UNSAFE_VALUE as unsafeValue } from './svg-policy';

export type SvgResult = { svg: string; removed: string[] };

/** Keep shapes and paint only. Scripts, links, styles, images, text and foreign content are removed. */
export function sanitizeSvg(markup: string): SvgResult {
  const removed = new Set<string>();
  const dom = parseDocument(markup, { xmlMode: true });
  const clean = (nodes: ChildNode[]): ChildNode[] =>
    nodes.filter((node) => {
      if (node.type === 'text') return node.data.trim() === '' || (node.parent instanceof Element && ['title', 'desc'].includes(node.parent.name.toLowerCase()));
      if (!(node instanceof Element)) return false;
      const name = node.name.toLowerCase();
      if (!tags.has(name)) {
        removed.add(`<${node.name}>`);
        return false;
      }
      for (const [attr, value] of Object.entries(node.attribs)) {
        const lower = attr.toLowerCase();
        if (!attributes.has(lower) || unsafeValue.test(value)) {
          removed.add(lower.startsWith('on') ? 'event handlers' : `${lower} attribute`);
          delete node.attribs[attr];
        }
      }
      node.children = clean(node.children);
      return true;
    });
  const roots = clean(dom.children).filter((n): n is Element => n instanceof Element && n.name.toLowerCase() === 'svg');
  const root = roots[0];
  if (!root) return { svg: '', removed: [...removed, 'missing <svg> root'] };
  root.attribs.xmlns = 'http://www.w3.org/2000/svg';
  if (!root.attribs['aria-hidden']) root.attribs['aria-hidden'] = 'true';
  return { svg: render(root, { xmlMode: true }), removed: [...removed] };
}
