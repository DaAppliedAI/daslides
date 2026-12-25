import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { BASE_CSS, themeCss, type PageDoc } from '@da-editor/page-engine';
import { StaticPage } from './canvas';
import { createViewStore } from './view-store';

/** A document's first page (or a given slide), drawn by the editor's renderer and scaled to its container. */
export function PagePreview({ doc, page = 0 }: { doc: PageDoc; page?: number }) {
  const scope = `pv-${useId().replace(/[^a-z0-9]/gi, '')}`;
  const store = useMemo(() => createViewStore({ doc, editing: null, proposed: new Set(), dragging: null }), [doc]);
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.25);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(el.clientWidth / doc.size.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [doc.size.width]);
  const id = doc.pages[page];
  return (
    <div ref={box} className={`${scope} dfp-doc dfs-doc`} style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', pointerEvents: 'none' }} aria-hidden="true">
      <style>{`${BASE_CSS}\n${themeCss(doc.theme, `.${scope}`)}`}</style>
      <div style={{ width: doc.size.width, height: doc.size.height, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
        {id && <StaticPage store={store} id={id} pageNo={page + 1} />}
      </div>
    </div>
  );
}
