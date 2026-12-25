import { useSyncExternalStore } from 'react';
import type { PageDoc, PageNode } from '@da-editor/page-engine';

export type ViewState = {
  doc: PageDoc;
  editing: string | null;
  proposed: ReadonlySet<string>;
  dragging: string | null;
};

/** A tiny external store so each block re-renders only when its own node changes. */
export function createViewStore(initial: ViewState) {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(next: Partial<ViewState>) {
      state = { ...state, ...next };
      listeners.forEach((l) => l());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
export type ViewStore = ReturnType<typeof createViewStore>;

export function useNode(store: ViewStore, id: string): PageNode | undefined {
  return useSyncExternalStore(store.subscribe, () => store.get().doc.nodes[id]);
}
export function useFlag(store: ViewStore, pick: (s: ViewState) => boolean) {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()));
}
export function useDocField<T>(store: ViewStore, pick: (d: PageDoc) => T) {
  return useSyncExternalStore(store.subscribe, () => pick(store.get().doc));
}
