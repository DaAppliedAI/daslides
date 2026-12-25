import { useLayoutEffect, useRef } from 'react';
import { Extension } from '@tiptap/core';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { richTextExtensions, type RichText } from '@da-editor/rich-text';

export const pinnedKey = new PluginKey<DecorationSet>('dfPinned');

/** A highlight that survives focus moving to the assist box or chat. */
const Pinned = Extension.create({
  name: 'dfPinned',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: pinnedKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const meta = tr.getMeta(pinnedKey) as { from: number; to: number } | null | undefined;
            if (meta === null) return DecorationSet.empty;
            if (meta) return DecorationSet.create(tr.doc, [Decoration.inline(meta.from, meta.to, { class: 'df-pinned' })]);
            return set.map(tr.mapping, tr.doc);
          },
        },
        props: { decorations: (state) => pinnedKey.getState(state) },
      }),
    ];
  },
});

const Placeholder = (text: string) =>
  Extension.create({
    name: 'dfPlaceholder',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            decorations(state) {
              const { doc } = state;
              const first = doc.firstChild;
              if (!text || doc.childCount !== 1 || !first || first.content.size) return null;
              return DecorationSet.create(doc, [Decoration.node(0, first.nodeSize, { class: 'df-placeholder', 'data-placeholder': text })]);
            },
          },
        }),
      ];
    },
  });

export type TextSelectionInfo = { from: number; to: number; empty: boolean; rect: DOMRect | null };

type Props = {
  id: string;
  content: RichText;
  className: string;
  style: React.CSSProperties;
  placeholder?: string;
  caret?: { x: number; y: number } | 'end' | 'all';
  onChange: (content: RichText) => void;
  onExit: (reason: 'escape' | 'blur') => void;
  onSelection: (info: TextSelectionInfo, editor: Editor) => void;
  onReady: (editor: Editor) => void;
};

/** The live editor for one text box. Only one is mounted at a time. */
export function TextEditor({ id, content, className, style, placeholder, caret, onChange, onExit, onSelection, onReady }: Props) {
  const handlers = useRef({ onChange, onExit, onSelection });
  useLayoutEffect(() => {
    handlers.current = { onChange, onExit, onSelection };
  });
  const editor = useEditor({
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
    extensions: [...richTextExtensions({ editor: true }), Pinned, Placeholder(placeholder ?? '')],
    content,
    editorProps: {
      attributes: { spellcheck: 'true', 'aria-label': placeholder ?? 'Text' },
      handleKeyDown: (_view, event) => {
        if (event.key === 'Escape') {
          handlers.current.onExit('escape');
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: e }) => handlers.current.onChange(e.getJSON() as RichText),
    onSelectionUpdate: ({ editor: e }) => report(e),
    onBlur: ({ event }) => {
      const next = event.relatedTarget as HTMLElement | null;
      // Moving into the editor's own toolbars keeps the session open.
      if (next?.closest('[data-keep-editing]')) return;
      handlers.current.onExit('blur');
    },
  });

  function report(e: Editor) {
    const { from, to, empty } = e.state.selection;
    let rect: DOMRect | null = null;
    if (!empty) {
      const a = e.view.coordsAtPos(from), b = e.view.coordsAtPos(to);
      rect = new DOMRect(Math.min(a.left, b.left), Math.min(a.top, b.top), Math.abs(b.right - a.left), Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top));
    }
    handlers.current.onSelection({ from, to, empty, rect }, e);
  }

  // Focus synchronously as the editor mounts, so keys typed right after the click are never lost.
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    onReady(editor);
    if (caret && typeof caret === 'object') {
      const hit = editor.view.posAtCoords({ left: caret.x, top: caret.y });
      editor.commands.focus(hit ? hit.pos : 'end', { scrollIntoView: false });
    } else if (caret === 'all') {
      editor.commands.focus(undefined, { scrollIntoView: false });
      editor.commands.selectAll();
    } else {
      editor.commands.focus('end', { scrollIntoView: false });
    }
    report(editor);
    // Mount once per editing session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  return <EditorContent editor={editor} data-id={id} className={`${className} is-editing`} style={style} />;
}
