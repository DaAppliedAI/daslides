import type { BoxMeasure, PageDoc, PageMeasure } from '@da-editor/page-engine';

/** Page-space geometry for pagination and layout checks. Reads the DOM; never writes. */
export function measurePage(pageEl: HTMLElement, doc: PageDoc): { page: PageMeasure; boxes: BoxMeasure[] } | null {
  const id = pageEl.dataset.id;
  const pageNode = id ? doc.nodes[id] : undefined;
  if (!id || pageNode?.type !== 'frame') return null;
  const base = pageEl.getBoundingClientRect();
  const scale = base.height / doc.size.height || 1;
  const y = (v: number) => (v - base.top) / scale;
  const padBottom = parseFloat(getComputedStyle(pageEl).paddingBottom) || 0;
  let limit = doc.size.height - padBottom;
  const flow: PageMeasure['flow'] = [];
  for (const child of Array.from(pageEl.children) as HTMLElement[]) {
    const cid = child.dataset.id;
    const node = cid ? doc.nodes[cid] : undefined;
    if (!cid || !node) continue;
    const rect = child.getBoundingClientRect();
    const chrome = node.type === 'frame' && (node.role === 'header' || node.role === 'footer');
    if (node.style.pin) {
      // A footer pinned to the bottom reserves the space above it.
      if (chrome && node.type === 'frame' && node.role === 'footer' && node.style.pin.bottom !== undefined) limit = Math.min(limit, y(rect.top));
      continue;
    }
    if (chrome && node.type === 'frame' && node.role === 'header') continue;
    if (chrome) {
      limit = Math.min(limit, y(rect.top));
      continue;
    }
    const entry: PageMeasure['flow'][number] = { id: cid, top: y(rect.top), bottom: y(rect.bottom) };
    if (node.type === 'text') {
      const blocks = Array.from((child.querySelector('.ProseMirror') ?? child).children) as HTMLElement[];
      entry.paragraphs = blocks.map((b) => {
        const r = b.getBoundingClientRect();
        return { top: y(r.top), bottom: y(r.bottom) };
      });
    }
    flow.push(entry);
  }
  const boxes: BoxMeasure[] = [];
  // Fixed-height text and clipping containers can hide content; report both.
  for (const el of Array.from(pageEl.querySelectorAll<HTMLElement>('[data-id]'))) {
    const node = doc.nodes[el.dataset.id!];
    if (!node || el === pageEl) continue;
    const fixedText = node.type === 'text' && typeof node.style.height === 'number';
    const clipping = node.type === 'frame' && node.style.clip;
    if (!fixedText && !clipping) continue;
    if (clipping) {
      // A clipping frame hides children that extend past its padding box.
      const box = el.getBoundingClientRect();
      const bottom = Math.max(...Array.from(el.children).map((c) => ((c as HTMLElement).style.position === 'absolute' ? -Infinity : c.getBoundingClientRect().bottom)));
      if (bottom > box.bottom + 1) boxes.push({ id: node.id, scrollHeight: Math.round((bottom - box.top) / scale), clientHeight: Math.round(box.height / scale) });
      continue;
    }
    boxes.push({ id: node.id, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight });
  }
  return { page: { pageId: id, limit, flow }, boxes };
}

/* ------------------------------------------------------------------ FLIP */

export function captureRects(root: HTMLElement) {
  const rects = new Map<string, DOMRect>();
  const els = root.querySelectorAll<HTMLElement>('[data-id]');
  if (els.length > 1500) return rects;
  els.forEach((el) => rects.set(el.dataset.id!, el.getBoundingClientRect()));
  return rects;
}

/** Animate elements from their old positions to their new ones (transform only). */
export function playFlip(root: HTMLElement, before: Map<string, DOMRect>, zoom: number) {
  if (!before.size || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.querySelectorAll<HTMLElement>('[data-id]').forEach((el) => {
    const old = before.get(el.dataset.id!);
    if (!old) return;
    const now = el.getBoundingClientRect();
    const dx = (old.left - now.left) / zoom, dy = (old.top - now.top) / zoom;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
    // Children already move with their parent; animate the outermost moved element only.
    const parent = el.parentElement?.closest<HTMLElement>('[data-id]');
    const parentOld = parent ? before.get(parent.dataset.id!) : undefined;
    if (parent && parentOld) {
      const p = parent.getBoundingClientRect();
      if (Math.abs(parentOld.left - p.left - (old.left - now.left)) < 0.5 && Math.abs(parentOld.top - p.top - (old.top - now.top)) < 0.5) return;
    }
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }], { duration: 200, easing: 'cubic-bezier(.2,.75,.25,1)' });
  });
}
