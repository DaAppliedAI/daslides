import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SaveQueue, type SaveSnapshot } from '@da-editor/kit';
import type { Actor, Diagnostic } from '@da-editor/contract';
import { applyTransaction, transaction, type PageDoc, type PageOp, type PageTransaction } from '@da-editor/page-engine';
import type { SurfaceHost } from './host';

type Entry = { tx: PageTransaction; inverse: PageOp[]; group?: string; label?: string };

export type CommitOptions = {
  label?: string;
  /** Consecutive commits with the same group undo as one step. */
  group?: string;
  /** Join the previous undo step (pagination after an edit). */
  merge?: boolean;
  actor?: Actor;
  expect?: Record<string, number>;
  /** History entries are skipped for undo/redo replays. */
  record?: boolean;
};

export type CommitOutcome = { ok: true; doc: PageDoc; changed: string[] } | { ok: false; reason: string; diagnostics: Diagnostic[]; staleIds?: string[] };

const pausedDiagnostic: Diagnostic = { severity: 'error', code: 'save-paused', message: 'Saving is paused until the last change is saved or the saved version is reloaded.' };

/** Document state with optimistic local commits, grouped undo and host persistence. */
export function useDocument(initial: PageDoc, host: SurfaceHost) {
  const [doc, setDoc] = useState(initial);
  const ref = useRef(doc);
  const undoStack = useRef<Entry[]>([]);
  const redoStack = useRef<Entry[]>([]);
  const [, bump] = useState(0);
  const own = useRef(new Set<string>());
  const [save, setSave] = useState<SaveSnapshot>({ state: 'saved', detail: 'Saved', unsaved: 0, blocked: false, canRetry: false });
  // Only host-acknowledged transactions count as saved; a failure pauses further writes.
  const queue = useMemo(
    () => new SaveQueue<PageTransaction>(async (tx) => {
      own.current.add(tx.id);
      const result = await host.commit(tx);
      if (!result.ok) own.current.delete(tx.id);
      return result.ok ? { ok: true } : { ok: false, reason: result.reason, diagnostics: result.diagnostics };
    }, (snapshot) => {
      setSave(snapshot);
      host.status?.(snapshot.detail);
    }),
    [host],
  );
  useEffect(() => {
    queue.attach();
    return () => queue.dispose();
  }, [queue]);
  const persist = useCallback((tx: PageTransaction) => queue.push(tx), [queue]);

  const commit = useCallback(
    (ops: PageOp[], options: CommitOptions = {}): CommitOutcome => {
      if (!ops.length) return { ok: true, doc: ref.current, changed: [] };
      if (queue.blocked) return { ok: false, reason: 'save-paused', diagnostics: [pausedDiagnostic] };
      const tx = transaction(ref.current, ops, {
        actor: options.actor ?? { kind: 'student' },
        ...(options.expect ? { expect: options.expect } : {}),
        ...(options.label ? { label: options.label } : {}),
        ...(options.group ? { group: options.group } : {}),
      });
      const result = applyTransaction(ref.current, tx);
      if (!result.ok) return { ok: false, reason: result.reason, diagnostics: result.diagnostics, ...('staleIds' in result ? { staleIds: result.staleIds } : {}) };
      ref.current = result.doc;
      setDoc(result.doc);
      if (options.record !== false) {
        const top = undoStack.current[undoStack.current.length - 1];
        if (top && (options.merge || (options.group && top.group === options.group))) {
          // Same gesture: keep the earliest inverse so one undo restores the start state.
          top.inverse = [...result.inverse, ...top.inverse];
          top.tx = { ...top.tx, ops: [...top.tx.ops, ...tx.ops] };
        } else {
          undoStack.current.push({ tx, inverse: result.inverse, ...(options.group ? { group: options.group } : {}), ...(options.label ? { label: options.label } : {}) });
          if (undoStack.current.length > 200) undoStack.current.shift();
        }
        redoStack.current = [];
        bump((n) => n + 1);
      }
      persist(tx);
      return { ok: true, doc: result.doc, changed: result.changed };
    },
    [persist, queue],
  );

  const step = useCallback(
    (from: React.MutableRefObject<Entry[]>, to: React.MutableRefObject<Entry[]>) => {
      if (queue.blocked) return null;
      const entry = from.current.pop();
      if (!entry) return null;
      const tx = transaction(ref.current, entry.inverse, { label: entry.label ?? 'Undo' });
      const result = applyTransaction(ref.current, tx);
      if (!result.ok) {
        // The document moved on underneath this step (e.g. an accepted agent edit).
        bump((n) => n + 1);
        return null;
      }
      to.current.push({ tx, inverse: result.inverse, ...(entry.group ? { group: entry.group } : {}), ...(entry.label ? { label: entry.label } : {}) });
      ref.current = result.doc;
      setDoc(result.doc);
      persist(tx);
      bump((n) => n + 1);
      return result.changed;
    },
    [persist],
  );
  const undo = useCallback(() => step(undoStack, redoStack), [step]);
  const redo = useCallback(() => step(redoStack, undoStack), [step]);

  // Changes from elsewhere replace the view unless they are our own echoes.
  useEffect(() => {
    if (!host.subscribe) return;
    return host.subscribe((next, change) => {
      if (own.current.delete(change.txId)) return;
      if (next.revision <= ref.current.revision) return;
      // Unsaved edits were built on an older version: do not overwrite them silently, and do not send them.
      if (queue.unsaved) {
        queue.conflict('this document changed somewhere else while your last changes were unsaved. Reload the saved version to continue.');
        return;
      }
      // Local undo steps predate this change; replaying them could overwrite it.
      undoStack.current = [];
      redoStack.current = [];
      ref.current = next;
      setDoc(next);
    });
  }, [host]);

  /** Show a newer saved version (e.g. after an accepted proposal). Refused while local edits are unsaved. */
  const adopt = useCallback((next: PageDoc) => {
    if (next.revision <= ref.current.revision) return true;
    if (queue.unsaved) {
      queue.conflict('this document changed while your last changes were unsaved. Reload the saved version to continue.');
      return false;
    }
    undoStack.current = [];
    redoStack.current = [];
    ref.current = next;
    setDoc(next);
    return true;
  }, [queue]);

  /** Replace the on-screen version with the host's saved one, dropping unsaved transactions and history. */
  const reload = useCallback(async () => {
    if (!host.load) return false;
    const saved = await host.load();
    queue.discard();
    own.current.clear();
    undoStack.current = [];
    redoStack.current = [];
    ref.current = saved;
    setDoc(saved);
    return true;
  }, [host, queue]);

  return {
    doc,
    ref,
    save,
    adopt,
    retrySave: save.canRetry ? () => queue.retry() : undefined,
    reload: host.load && save.blocked ? reload : undefined,
    commit,
    undo,
    redo,
    canUndo: undoStack.current.length > 0,
    canRedo: redoStack.current.length > 0,
    undoLabel: undoStack.current[undoStack.current.length - 1]?.label,
  };
}
