import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowElbowDownLeft, ArrowUp, CaretRight, ChatCircleText, MagnifyingGlass, PencilSimpleLine, Question, Quotes, TextB, TextItalic, TextUnderline, ArrowsIn,
} from '@da-editor/kit/icons';
import { FellowGlyph, useDismiss } from '@da-editor/kit';

/* ------------------------------------------------------------- text pill */

export type PillCommand = 'edit' | 'rewrite' | 'shorten' | 'evidence' | 'explain' | 'chat';
export function TextPill({ at, marks, onCommand, onMark, colorMenu, onCite, canChat, available }: {
  at: { left: number; top: number };
  marks: { bold: boolean; italic: boolean; underline: boolean };
  onCommand: (c: PillCommand) => void;
  onMark: (m: 'bold' | 'italic' | 'underline') => void;
  colorMenu: ReactNode;
  onCite?: (() => void) | undefined;
  /** Shown only when the host can prepare its DaFellow draft. */
  canChat?: boolean;
  /** Only actions the host actually offers are shown (all, when omitted). */
  available?: { edit: boolean; rewrite: boolean; evidence: boolean; explain: boolean };
}) {
  const action = (command: PillCommand, icon: ReactNode, label: string, cls = '') => (
    <button type="button" className={cls} onMouseDown={(e) => e.preventDefault()} onClick={() => onCommand(command)}>
      {icon}
      <span>{label}</span>
    </button>
  );
  return (
    <div className="dfs-pill" role="toolbar" aria-label="Selected text" style={{ left: at.left, top: at.top }} data-keep-editing>
      {(available?.edit ?? true) && action('edit', <FellowGlyph size={16} cutout="#1d221f" />, 'DaFellow', 'is-fellow')}
      {(available?.rewrite ?? true) && action('rewrite', <PencilSimpleLine size={15} />, 'Rewrite')}
      {(available?.rewrite ?? true) && action('shorten', <ArrowsIn size={15} />, 'Shorten')}
      {(available?.evidence ?? true) && action('evidence', <MagnifyingGlass size={15} />, 'Find evidence')}
      {(available?.explain ?? true) && action('explain', <Question size={15} />, 'Explain')}
      {(!available || Object.values(available).some(Boolean)) && <i />}
      {(['bold', 'italic', 'underline'] as const).map((mark) => (
        <button key={mark} type="button" className="is-icon" aria-label={mark} aria-pressed={marks[mark]} onMouseDown={(e) => e.preventDefault()} onClick={() => onMark(mark)}>
          {mark === 'bold' ? <TextB size={15} weight="bold" /> : mark === 'italic' ? <TextItalic size={15} /> : <TextUnderline size={15} />}
        </button>
      ))}
      {colorMenu}
      {onCite && (
        <button type="button" className="is-icon" aria-label="Cite a source" title="Cite a source" onMouseDown={(e) => e.preventDefault()} onClick={onCite}>
          <Quotes size={15} />
        </button>
      )}
      {canChat && (
        <button type="button" className="is-icon" aria-label="Add to DaFellow" title="Add to DaFellow’s draft" onMouseDown={(e) => e.preventDefault()} onClick={() => onCommand('chat')}>
          <ChatCircleText size={15} />
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ assist box */

export type AssistChoice = { kind: 'quick'; command: 'improve' | 'grammar' | 'shorten' | 'longer' | 'simplify'; label: string } | { kind: 'tone'; tone: string } | { kind: 'evidence' } | { kind: 'explain' };

const choices: Array<{ group: string; items: Array<{ choice: AssistChoice; label: string }> }> = [
  {
    group: 'Edit selection',
    items: [
      { choice: { kind: 'quick', command: 'improve', label: 'Improve writing' }, label: 'Improve writing' },
      { choice: { kind: 'quick', command: 'grammar', label: 'Fix spelling & grammar' }, label: 'Fix spelling & grammar' },
      { choice: { kind: 'quick', command: 'shorten', label: 'Make shorter' }, label: 'Make shorter' },
      { choice: { kind: 'quick', command: 'longer', label: 'Make longer' }, label: 'Make longer' },
      { choice: { kind: 'quick', command: 'simplify', label: 'Simplify language' }, label: 'Simplify language' },
    ],
  },
  { group: 'Use course sources', items: [{ choice: { kind: 'evidence' }, label: 'Find evidence in course sources' }, { choice: { kind: 'explain' }, label: 'Explain this' }] },
];
const tones = ['Academic', 'Confident', 'Friendly', 'Concise'];

export function AssistBox({ at, quote, onInstruction, onChoice, onClose, note, working, extra }: {
  at: { left: number; top: number };
  quote: string;
  onInstruction: (text: string) => void;
  onChoice: (c: AssistChoice) => void;
  onClose: () => void;
  note: string | null;
  working: boolean;
  /** Results (evidence) shown under the input instead of the menu. */
  extra?: ReactNode;
}) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const [tone, setTone] = useState(false);
  const flat = choices.flatMap((g) => g.items);
  const filtered = text ? flat.filter((i) => i.label.toLowerCase().includes(text.toLowerCase())) : flat;
  const ref = useDismiss(true, onClose);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
  }, []);
  if (working)
    return (
      <div className="dfs-assist" style={{ left: at.left, top: at.top }} data-keep-editing ref={ref}>
        <div className="dfs-working" role="status">
          <span className="dfs-spinner" />
          DaFellow is working on “{quote.length > 48 ? `${quote.slice(0, 47)}…` : quote}”
        </div>
      </div>
    );
  return (
    <div className="dfs-assist" style={{ left: at.left, top: at.top }} data-keep-editing ref={ref}>
      <div className="dfs-assist-input">
        <FellowGlyph size={18} />
        <input
          ref={input}
          value={text}
          placeholder="Tell DaFellow what to change…"
          aria-label="Instruction for DaFellow"
          onChange={(e) => {
            setText(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(filtered.length - 1, a + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const pick = filtered[active];
              if (pick && (!text || filtered.length > 0) && !(text && pick.label.toLowerCase() !== text.toLowerCase() && text.split(' ').length > 2)) onChoice(pick.choice);
              else if (text.trim()) onInstruction(text.trim());
            }
          }}
        />
        <button type="button" className="dfs-btn" aria-label="Send" disabled={!text.trim()} onClick={() => onInstruction(text.trim())}>
          <ArrowUp size={16} weight="bold" />
        </button>
      </div>
      {note || extra ? (
        <div className="dfs-assist-note">
          {note && <p style={{ margin: 0 }}>{note}</p>}
          {extra}
        </div>
      ) : (
        <div className="dfs-menu" role="menu">
          {choices.map((group) => {
            const items = group.items.filter((i) => filtered.includes(i));
            if (!items.length) return null;
            return (
              <div key={group.group}>
                <p className="dfs-menu-group">{group.group}</p>
                {items.map((item) => (
                  <button key={item.label} type="button" className="dfs-menu-item" data-active={filtered[active] === item} onMouseEnter={() => setActive(filtered.indexOf(item))} onClick={() => onChoice(item.choice)}>
                    {item.label}
                    {filtered[active] === item && <ArrowElbowDownLeft size={13} style={{ marginLeft: 'auto', opacity: 0.6 }} />}
                  </button>
                ))}
                {group.group === 'Edit selection' && !text && (
                  <div style={{ position: 'relative' }}>
                    <button type="button" className="dfs-menu-item" onClick={() => setTone((t) => !t)} aria-expanded={tone}>
                      Change tone <CaretRight size={13} style={{ marginLeft: 'auto' }} />
                    </button>
                    {tone && (
                      <div className="dfs-menu" style={{ position: 'absolute', left: 'calc(100% + 6px)', top: -6, minWidth: 160 }}>
                        {tones.map((t) => (
                          <button key={t} type="button" className="dfs-menu-item" onClick={() => onChoice({ kind: 'tone', tone: t })}>
                            {t}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {text && !filtered.length && <p className="dfs-menu-group">Press Enter to send to DaFellow</p>}
        </div>
      )}
      <p className="dfs-assist-quote">Selection: “{quote}”</p>
    </div>
  );
}

/* --------------------------------------------------------- proposal card */

/** Word-level diff for previews. */
