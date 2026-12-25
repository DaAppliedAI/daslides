import { memo, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { plainText, richTextToHtml, type FieldName } from '@da-editor/rich-text';
import { boxCss, nodeCss, textCss, type Css, type Layout, type PageDoc } from '@da-editor/page-engine';
import { sanitizeSvgInBrowser } from './svg';
import { useDocField, useFlag, useNode, type ViewStore } from './view-store';

export function toReact(css: Css): CSSProperties {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(css)) out[k.startsWith('--') ? k : k.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
  return out as CSSProperties;
}

/** Inline style for a text box: box + overrides only; role styles come from theme classes. */
export function textStyle(node: Extract<PageDoc['nodes'][string], { type: 'text' }>, parent: Layout | null): CSSProperties {
  const overrides = textCss(node.text);
  if (node.text.paragraphGap === undefined) delete overrides['--pgap'];
  return toReact({ ...boxCss(node.style, parent), ...overrides });
}

type NodeProps = {
  store: ViewStore;
  id: string;
  parent: Layout | null;
  pageNo: number;
  /** Omitted for static views (slide thumbnails): text never swaps to the live editor. */
  renderEditor?: ((id: string, className: string, style: CSSProperties) => ReactNode) | undefined;
};

const svgCache = new Map<string, string>();
function safeSvg(svg: string) {
  let clean = svgCache.get(svg);
  if (clean === undefined) {
    clean = sanitizeSvgInBrowser(svg);
    if (svgCache.size > 500) svgCache.clear();
    svgCache.set(svg, clean);
  }
  return clean;
}

export const NodeView = memo(function NodeView({ store, id, parent, pageNo, renderEditor }: NodeProps) {
  const node = useNode(store, id);
  const editing = useFlag(store, (s) => s.editing === id);
  const proposed = useFlag(store, (s) => s.proposed.has(id));
  const pages = useDocField(store, (d) => d.pages.length);
  const title = useDocField(store, (d) => d.title);
  if (!node) return null;
  const cls = proposed ? ' is-proposed' : '';
  const common = { 'data-id': id, ...(node.locked ? { 'data-locked': '' } : {}), ...(node.name ? { 'data-name': node.name } : {}) };
  switch (node.type) {
    case 'frame': {
      const doc = store.get().doc;
      const style = toReact(nodeCss(doc, node, parent));
      return (
        <div className={`dfp-frame${cls}`} {...common} {...(node.role ? { 'data-role': node.role } : {})} style={style}>
          {node.children.map((child) => (
            <NodeView key={child} store={store} id={child} parent={node.layout} pageNo={pageNo} renderEditor={renderEditor} />
          ))}
        </div>
      );
    }
    case 'text': {
      const className = `dfp-text t-${node.role}${cls}`;
      const style = textStyle(node, parent);
      if (editing && renderEditor) return <>{renderEditor(id, className, style)}</>;
      const empty = !plainText(node.content).trim();
      const html = richTextToHtml(node.content, {
        field: (name: FieldName) => (name === 'page' ? String(pageNo).padStart(2, '0') : name === 'pages' ? String(pages).padStart(2, '0') : title),
      });
      return (
        <div
          className={`${className}${empty && node.placeholder ? ' is-empty-static' : ''}`}
          {...common}
          data-role={node.role}
          {...(node.placeholder ? { 'data-placeholder': node.placeholder } : {})}
          style={style}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      );
    }
    case 'image': {
      const doc = store.get().doc;
      return <img className={`dfp-image${cls}`} {...common} src={node.src.startsWith('asset:') ? '' : node.src} alt={node.alt} draggable={false} style={{ ...toReact(nodeCss(doc, node, parent)), objectFit: node.fit }} />;
    }
    case 'shape': {
      const doc = store.get().doc;
      return <div className={`dfp-shape${cls}`} {...common} data-shape={node.shape} style={toReact(nodeCss(doc, node, parent))} />;
    }
    case 'graphic': {
      const doc = store.get().doc;
      return <div className={`dfp-graphic${cls}`} {...common} style={toReact(nodeCss(doc, node, parent))} dangerouslySetInnerHTML={{ __html: safeSvg(node.svg) }} />;
    }
  }
});

/** A page mounts its content only near the viewport; far pages are blank boxes of the right size. */
export function PageSlot({ store, id, index, root, renderEditor, label }: { store: ViewStore; id: string; index: number; root: HTMLElement | null; renderEditor: NodeProps['renderEditor']; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const size = useDocField(store, (d) => d.size);
  const [near, setNear] = useState(index < 2);
  useEffect(() => {
    const el = ref.current;
    if (!el || !root) return;
    const io = new IntersectionObserver(([entry]) => setNear(!!entry?.isIntersecting), { root, rootMargin: '150% 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);
  const page = useNode(store, id);
  const doc = store.get().doc;
  return (
    <div ref={ref} className="dfs-page-wrap" data-page-slot={id} style={{ width: size.width, height: size.height }}>
      <div className="dfs-page-label">
        <strong>{index + 1}</strong> {label}
      </div>
      {near && page?.type === 'frame' ? (
        <section className="dfp-page" data-id={id} data-page="" style={toReact(nodeCss(doc, page, null, true))}>
          {page.children.map((child) => (
            <NodeView key={child} store={store} id={child} parent={page.layout} pageNo={index + 1} renderEditor={renderEditor} />
          ))}
        </section>
      ) : (
        <div className="dfs-page-placeholder" style={{ width: size.width, height: size.height }} />
      )}
    </div>
  );
}

/** A page drawn with the editor's own renderer, without editors (thumbnails, previews). */
export function StaticPage({ store, id, pageNo }: { store: ViewStore; id: string; pageNo: number }) {
  const page = useNode(store, id);
  if (page?.type !== 'frame') return null;
  const doc = store.get().doc;
  return (
    <section className="dfp-page" style={toReact(nodeCss(doc, page, null, true))}>
      {page.children.map((child) => <NodeView key={child} store={store} id={child} parent={page.layout} pageNo={pageNo} />)}
    </section>
  );
}
