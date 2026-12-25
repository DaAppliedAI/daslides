import { rt } from '@da-editor/rich-text';
import { newNodeId, type FrameNode, type PageNode, type TextNode } from '@da-editor/page-engine';

export type InsertKind = 'text' | 'heading' | 'label' | 'card' | 'columns' | 'callout' | 'divider' | 'image';

const text = (role: TextNode['role'], placeholder: string, extra: Partial<TextNode> = {}): TextNode => ({
  id: newNodeId('t'), type: 'text', role, style: {}, text: {}, content: rt.doc(), placeholder, ...extra,
});

/** Sensible, theme-aware building blocks. Returns nodes root-first plus the text to focus. */
export function buildInsert(kind: InsertKind, image?: { src: string; alt: string }): { nodes: PageNode[]; focus?: string } {
  switch (kind) {
    case 'text': {
      const t = text('body', 'Start writing…');
      return { nodes: [t], focus: t.id };
    }
    case 'heading': {
      const t = text('heading', 'Heading');
      return { nodes: [t], focus: t.id };
    }
    case 'label': {
      const t = text('label', 'Label');
      return { nodes: [t], focus: t.id };
    }
    case 'card': {
      const label = text('label', 'Label'), body = text('body', 'What should the reader take from this?');
      const frame: FrameNode = { id: newNodeId('f'), type: 'frame', name: 'Card', role: 'card', layout: { type: 'stack', direction: 'vertical', gap: 8 }, style: { padding: [16, 18, 16, 18], fill: '$surface', radius: 10 }, children: [label.id, body.id] };
      return { nodes: [frame, label, body], focus: label.id };
    }
    case 'columns': {
      const a = text('body', 'Left column'), b = text('body', 'Right column');
      const frame: FrameNode = { id: newNodeId('f'), type: 'frame', name: 'Columns', layout: { type: 'grid', columns: ['1fr', '1fr'], gap: 28 }, style: {}, children: [a.id, b.id] };
      return { nodes: [frame, a, b], focus: a.id };
    }
    case 'callout': {
      const t = text('body', 'The one thing to remember', { text: { weight: 650, color: '$accent' } });
      const frame: FrameNode = { id: newNodeId('f'), type: 'frame', name: 'Callout', layout: { type: 'stack', direction: 'horizontal', gap: 12, align: 'center' }, style: { padding: [10, 16, 10, 16], fill: '$accent-soft', radius: 8 }, children: [t.id] };
      return { nodes: [frame, t], focus: t.id };
    }
    case 'divider':
      return { nodes: [{ id: newNodeId('s'), type: 'shape', shape: 'line', style: { border: { width: 1, color: '$line', sides: ['top'] }, margin: [6, 0, 6, 0] } }] };
    case 'image':
      return { nodes: [{ id: newNodeId('i'), type: 'image', style: { width: 'fill', height: 220, radius: 8 }, src: image?.src ?? '', alt: image?.alt ?? '', fit: 'cover' }] };
  }
}
