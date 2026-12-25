import type { ReviewPort, ShellPreferences } from '@da-editor/kit';
import type { Actor, Anchor, CommitResult, DocumentChange, Proposal } from '@da-editor/contract';
import type { Reference } from '@da-editor/citations';
import type { Packet } from '@da-editor/contract/context';
import type { PageDoc, PageOp, PageTransaction } from '@da-editor/page-engine';

/** Quick actions run as one bounded model call by the host (tier 1); never a chat turn. */
export type QuickCommand = 'improve' | 'grammar' | 'shorten' | 'longer' | 'simplify' | 'rewrite' | 'tone';
export type QuickRequest = {
  command: QuickCommand;
  tone?: string;
  anchor: Anchor;
  /** The exact selected text and a little surrounding context. */
  text: string;
  before: string;
  after: string;
  /** Exactly what the model is given (tier-1 budget), built by the editor. */
  context?: Packet;
};

/** A passage from a course source that supports the selected claim. */
export type Evidence = { sourceId: string; title: string; quote: string; locator: string; score?: number };
export type AgentReply = { text: string; explanation?: string } | { error: string };
export type InstructionReply = { tx: PageTransaction; explanation: string } | { message: string } | { error: string };

/** The assessment a document is written for, as the host knows it (verified course context). */
export type Brief = {
  assessmentId: string;
  title: string;
  course: string;
  due?: string;
  weight?: string;
  summary: string;
  requirements: Array<{ id: string; text: string }>;
  /** Course material DaFellow may cite (replaces the old "Class" tab). */
  sources: Array<{ id: string; title: string; kind: string; reference?: Reference }>;
};

/**
 * What the editing surface needs from its host. In DaFellow the platform implements
 * this over the protocol; the dev harness implements it in memory.
 */
/** The host's answer to a draft preparation. A prepared selection is not a sent task. */
export type PrepareResult =
  /** `delivered` says what reached the draft: the selection only, or the selection and the typed words. */
  | { ok: true; delivered: 'selection' | 'selection_and_text'; note?: string }
  | { ok: false; reason: string };

/**
 * Board 28 G2–G3 · in DaFellow, its one companion comes to this editor: to the selection bar (toolbar, silent) or to
 * the selection with the composer open (ask). Pixels are this frame's own. Mirrors the public `presentCompanion`.
 */
export type CompanionRequest = {
  mode: 'toolbar' | 'ask';
  anchor: { x: number; y: number; width: number; height: number };
  greeting?: { title: string; detail?: string };
  placeholder?: string;
  options?: Array<{ id: string; group: string; label: string; detail?: string; icon?: 'sparkle' | 'text' | 'pencil' | 'shorten' | 'search' | 'question' | 'quote' | 'notes' | 'link' | 'chart' | 'table'; text: string }>;
};

export type SurfaceHost = {
  /** Persist a transaction the surface already validated and applied locally. */
  commit(tx: PageTransaction): Promise<CommitResult<PageOp>>;
  /** Changes made elsewhere (agent tasks, other devices). */
  subscribe?(listener: (doc: PageDoc, change: DocumentChange) => void): () => void;
  /** The authoritative saved document, used to recover after a refused or failed save. */
  load?(): Promise<PageDoc>;
  /** Optional preference port for layout; without it, layout choices last for this session. */
  preferences?: ShellPreferences;
  agent?: {
    open?(): Promise<void>;
    /** One-call quick edits (tier 1). Absent in installed apps until the host admits it; the controls are hidden. */
    quick?(request: QuickRequest): Promise<AgentReply>;
    /** Free-form instruction scoped to the anchor (tier 2 or 3, host-owned). */
    instruct?(instruction: string, anchor: Anchor, doc: PageDoc): Promise<InstructionReply>;
    explain?(anchor: Anchor, text: string): Promise<{ message: string }>;
    findEvidence?(anchor: Anchor, text: string): Promise<{ message: string; results?: Evidence[] }>;
    /**
     * Prepare the host's single DaFellow draft with this selection (and optional words). Mirrors the public
     * `handoffSelection`: it never sends a task. Resolves only after the host admitted or refused it.
     */
    prepare?(request: { anchor: Anchor; quote: string; nodeRevisions: Record<string, number>; text?: string }): Promise<PrepareResult>;
    /** The host's companion: where it stands and what it offers here; null sends it home. */
    companion?(request: CompanionRequest | null): Promise<unknown>;
    /** Reviewer task: read the brief and the document, leave anchored comments. Never edits. */
    checkBrief?(doc: PageDoc, context: Packet): Promise<{ message: string; comments?: Array<{ text: string; nodeId?: string }> }>;
    /** Layout suggestions for the selection or page, returned as a proposal. */
    design?(doc: PageDoc, focus: string | null): Promise<InstructionReply>;
  };
  /** Assessment context for the Brief panel; null when the document is not for an assessment. */
  brief?(): Promise<Brief | null>;
  /**
   * Agent changes prepared while the editor was closed (or by background tasks).
   * They wait here until the student accepts or rejects them in the editor.
   */
  proposals?: {
    list(): Promise<Array<Proposal<PageOp>>>;
    /**
     * The owner's authoritative decision on a host-kept proposal (by its real id). When present, the editor never
     * applies the proposal itself; the accepted result comes back as the saved document.
     */
    decide?(id: string, accept: boolean): Promise<CommitResult<PageOp>>;
    /** Legacy local hosts: the editor applied the change itself and reports the outcome. */
    resolve?(id: string, outcome: 'accepted' | 'rejected' | 'stale'): void;
  };
  exportPdf?(doc: PageDoc): void;
  exportHtml?(doc: PageDoc): void;
  /** Submission is the platform's explicit, student-confirmed action. */
  handIn?(doc: PageDoc): void;
  /** Share actions owned by the platform (permissions, links). */
  share?: { invite?(): void; copyLink?(): void; manage?(): void };
  /** The selection the student is pointing at, so the host's DaFellow pane can use it as context. */
  onSelection?(selection: { anchor: Anchor; quote: string; before: string; after: string } | null): void;
  /** Brief status text for the host chrome (saving, saved, offline). */
  status?(text: string): void;
  /** Board 28 G1–G9 · DaFellow's composer holds the review's controls and list; its clicks come back here. */
  review?: ReviewPort;
};

export type { Actor };
