import { useState, type ReactNode } from 'react';
import {
  ArrowClockwise, ArrowCounterClockwise, ArrowDown, ArrowUp, ArrowsOutLineHorizontal, Books, CaretDown, Cards, ChatCircleText, CheckCircle, ClipboardText, Columns,
  Copy, CornersOut, Eraser, EyeSlash, FileText, Highlighter, Image as ImageIcon, LinkSimple, ListBullets, ListChecks, ListNumbers, Lock, LockOpen, MagicWand,
  MagnifyingGlass, MagnifyingGlassMinus, MagnifyingGlassPlus, Minus, NotePencil, Notepad, Play, PlusSquare, Printer, Quotes, Rows, Scissors, SidebarSimple, Square, TextAa,
  TextAlignCenter, TextAlignJustify, TextAlignLeft, TextAlignRight, TextB, TextHOne, TextIndent, TextItalic, TextOutdent, TextStrikethrough, TextSubscript,
  TextSuperscript, TextT, TextUnderline, Timer, Trash,
} from '@da-editor/kit/icons';
import { styleNames, type CiteStyle } from '@da-editor/citations';
import { Big, Card, Drop, Fellow, FellowGlyph, Group, MenuItem, MenuLabel, Row, Rows as Stack, Swatches, Tool, type Command, type ShellTab } from '@da-editor/kit';
import { builtinThemes, resolveTextStyle, type PageDoc, type PageNode, type TextRole, type Theme } from '@da-editor/page-engine';
import { cssColor } from '@da-editor/rich-text';
import type { InsertKind } from './inserts';

export type MarkName = 'bold' | 'italic' | 'underline' | 'strike' | 'subscript' | 'superscript';
export type PanelId = 'brief' | 'review' | 'outline';

/** Everything a ribbon can ask the editor to do. Ribbons stay free of editor internals. */
export type RibbonApi = {
  doc: PageDoc;
  slides: boolean;
  selected: PageNode | null;
  isPage: boolean;
  editing: boolean;
  hasTextSelection: boolean;
  marks: Record<MarkName, boolean>;
  textAttrs: { font: string | null; size: number | null };
  history: { undo(): void; redo(): void; canUndo: boolean; canRedo: boolean; undoLabel?: string | undefined };
  clipboard: { cut(): void; copy(): void; paste(): void; canPaste: boolean };
  text: {
    toggle(mark: MarkName): void;
    color(token: string | null): void;
    highlight(token: string | null): void;
    font(key: string): void;
    size(px: number | 'up' | 'down'): void;
    align(value: 'left' | 'center' | 'right' | 'justify'): void;
    list(kind: 'bullet' | 'ordered'): void;
    indent(dir: 1 | -1): void;
    lineHeight(value: number): void;
    link(): void;
    clear(): void;
    role(role: TextRole): void;
  };
  insert(kind: InsertKind | 'page'): void;
  pickImage(file: File): void;
  design: { theme(theme: Theme): void; page(size: 'letter' | 'a4' | 'letter-landscape' | 'slide'): void; margins(px: number): void };
  block: {
    move(delta: -1 | 1): void;
    canMove: { up: boolean; down: boolean };
    duplicate(): void;
    remove(): void;
    lock(): void;
    update(set: Record<string, unknown>, label: string, group?: string): void;
  };
  refs: { cite(): void; list(): void; style(style: CiteStyle): void; check(): void; library(): void };
  fellow: { open(): void; checkBrief(): void; findEvidence(): void; cite(): void; design(): void; notes(): void; rehearse(): void; addToChat(): void; canChat: boolean };
  slide: { add(): void; duplicate(): void; remove(): void; present(): void; notesOpen: boolean; toggleNotes(): void };
  view: { zoom: number; setZoom(z: number): void; fit(): void; panel: PanelId | null; setPanel(p: PanelId | null): void; focus: boolean; setFocus(f: boolean): void; /** Absent when the host cannot produce a PDF. */ print: (() => void) | undefined };
  checks: number;
  suggestions: number;
};

const sizes = [9, 10, 11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 32, 40, 48, 56, 64, 72];
const fontLabel = (doc: PageDoc, key: string | null) => {
  if (!key) return 'Theme font';
  const stack = doc.theme.fonts[key];
  return stack ? stack.split(',')[0]!.replace(/['"]/g, '').replace(' Variable', '') : key;
};

/* --------------------------------------------------------------- shared */

function Clipboard({ api }: { api: RibbonApi }) {
  return (
    <Group label="Clipboard">
      <Big icon={<ClipboardText size={20} />} label="Paste" onClick={api.clipboard.paste} disabled={!api.clipboard.canPaste} />
      <Stack>
        <Row>
          <Tool icon={<Scissors size={17} />} label="Cut (⌘X)" onClick={api.clipboard.cut} disabled={!api.selected || api.isPage} />
          <Tool icon={<Copy size={17} />} label="Copy (⌘C)" onClick={api.clipboard.copy} disabled={!api.selected || api.isPage} />
        </Row>
        <Row>
          <Tool icon={<ArrowCounterClockwise size={17} />} label={`Undo${api.history.undoLabel ? ` ${api.history.undoLabel.toLowerCase()}` : ''} (⌘Z)`} onClick={api.history.undo} disabled={!api.history.canUndo} />
          <Tool icon={<ArrowClockwise size={17} />} label="Redo (⇧⌘Z)" onClick={api.history.redo} disabled={!api.history.canRedo} />
        </Row>
      </Stack>
    </Group>
  );
}

function ColorTool({ api, kind, disabled }: { api: RibbonApi; kind: 'color' | 'highlight'; disabled: boolean }) {
  return (
    <Drop value={kind === 'color' ? <span className="ps-color-a">A</span> : <Highlighter size={16} />} title={kind === 'color' ? 'Text color' : 'Highlight'}>
      {(close) => (
        <>
          <MenuLabel>{kind === 'color' ? 'Text color' : 'Highlight'}</MenuLabel>
          {disabled ? <MenuLabel>Select text first.</MenuLabel> : <Swatches colors={api.doc.theme.colors} allowNone onPick={(t) => { close(); if (kind === 'color') api.text.color(t); else api.text.highlight(t); }} />}
        </>
      )}
    </Drop>
  );
}

function FontControls({ api, compact }: { api: RibbonApi; compact?: boolean }) {
  const on = !!api.selected && api.selected.type === 'text' && !api.selected.locked;
  const resolved = api.selected?.type === 'text' ? resolveTextStyle(api.selected, api.doc.theme) : null;
  const font = api.textAttrs.font ?? resolved?.font ?? null;
  const size = api.textAttrs.size ?? resolved?.size ?? null;
  return (
    <>
      <Drop value={fontLabel(api.doc, font)} width={compact ? 132 : 158} title="Font">
        {(close) => Object.keys(api.doc.theme.fonts).map((key) => (
          <MenuItem key={key} label={<span style={{ fontFamily: `var(--f-${key})` }}>{fontLabel(api.doc, key)}</span>} active={font === key} onClick={() => { close(); api.text.font(key); }} />
        ))}
      </Drop>
      <Drop value={size ? String(Math.round(size * 10) / 10) : '—'} width={compact ? 62 : 70} title="Size">
        {(close) => sizes.map((s) => <MenuItem key={s} label={String(s)} active={size === s} onClick={() => { close(); api.text.size(s); }} />)}
      </Drop>
      {!compact && <Tool icon={<span className="ps-grow">A<sup>+</sup></span>} label="Larger" disabled={!on} onClick={() => api.text.size('up')} />}
    </>
  );
}

function MarkTools({ api, set }: { api: RibbonApi; set: MarkName[] }) {
  const on = !!api.selected && api.selected.type === 'text' && !api.selected.locked;
  const icon: Record<MarkName, ReactNode> = {
    bold: <TextB size={17} weight="bold" />, italic: <TextItalic size={17} />, underline: <TextUnderline size={17} />, strike: <TextStrikethrough size={17} />,
    subscript: <TextSubscript size={17} />, superscript: <TextSuperscript size={17} />,
  };
  const label: Record<MarkName, string> = { bold: 'Bold (⌘B)', italic: 'Italic (⌘I)', underline: 'Underline (⌘U)', strike: 'Strikethrough', subscript: 'Subscript', superscript: 'Superscript' };
  return <>{set.map((m) => <Tool key={m} icon={icon[m]} label={label[m]} pressed={on && api.marks[m]} disabled={!on} onClick={() => api.text.toggle(m)} />)}</>;
}

function AlignTools({ api }: { api: RibbonApi }) {
  const t = api.selected?.type === 'text' ? api.selected : null;
  const on = !!t && !t.locked;
  const align = t ? (resolveTextStyle(t, api.doc.theme).align ?? 'left') : 'left';
  return (
    <>
      <Tool icon={<TextAlignLeft size={17} />} label="Align left" pressed={on && align === 'left'} disabled={!on} onClick={() => api.text.align('left')} />
      <Tool icon={<TextAlignCenter size={17} />} label="Center" pressed={on && align === 'center'} disabled={!on} onClick={() => api.text.align('center')} />
      <Tool icon={<TextAlignRight size={17} />} label="Align right" pressed={on && align === 'right'} disabled={!on} onClick={() => api.text.align('right')} />
      <Tool icon={<TextAlignJustify size={17} />} label="Justify" pressed={on && align === 'justify'} disabled={!on} onClick={() => api.text.align('justify')} />
    </>
  );
}

/** Folded Styles group: the same roles as a menu. */
function styleFold(api: RibbonApi, roles: Array<[TextRole, string]>) {
  const current = api.selected?.type === 'text' ? api.selected.role : null;
  return {
    icon: <TextAa size={20} />,
    menu: (close: () => void) => roles.map(([role, label]) => <MenuItem key={role} label={label} active={current === role} onClick={() => { close(); api.text.role(role); }} />),
  };
}

function StyleGallery({ api, roles }: { api: RibbonApi; roles: Array<[TextRole, string]> }) {
  const [more, setMore] = useState(false);
  const current = api.selected?.type === 'text' ? api.selected.role : null;
  const shown = more ? roles : roles.slice(0, 4);
  return (
    <div className="ek-gallery">
      {shown.map(([role, label]) => {
        const s = resolveTextStyle({ role, text: {} }, api.doc.theme);
        return (
          <Card key={role} label={label} pressed={current === role} onClick={() => api.text.role(role)}>
            <span className="dfs-doc" style={{ fontFamily: `var(--f-${s.font ?? 'sans'})`, fontWeight: s.weight, fontStyle: s.italic ? 'italic' : undefined, color: s.color ? cssColor(s.color) : undefined, fontSize: Math.max(13, Math.min(21, (s.size ?? 14) * 0.5 + 7)), textTransform: s.transform === 'uppercase' ? 'uppercase' : undefined }}>Aa</span>
          </Card>
        );
      })}
      <button type="button" className="ek-gallery-more" aria-label={more ? 'Fewer styles' : 'More styles'} onClick={() => setMore((m) => !m)}>
        <CaretDown size={13} style={{ transform: more ? 'rotate(180deg)' : 'none' }} />
      </button>
    </div>
  );
}

function ThemeGallery({ api }: { api: RibbonApi }) {
  return (
    <div className="ek-gallery">
      {builtinThemes.map((t) => (
        <Card key={t.name} label={t.name} pressed={api.doc.theme.name === t.name} onClick={() => api.design.theme(t)} width={84}>
          <span className="ps-theme" style={{ background: t.colors.paper, borderColor: t.colors.line }}>
            <span style={{ fontFamily: t.fonts[t.text.title?.font ?? 'sans'], fontWeight: t.text.title?.weight, color: t.colors.ink }}>Aa</span>
            <span className="ps-theme-bars"><i style={{ background: t.colors.accent }} /><i style={{ background: t.colors['accent-2'] }} /><i style={{ background: t.colors.surface }} /></span>
          </span>
        </Card>
      ))}
    </div>
  );
}

function DaFellow({ api, kind }: { api: RibbonApi; kind: 'docs' | 'slides' }) {
  return (
    <Group label="DaFellow" fellow>
      <Fellow mark icon={<FellowGlyph size={22} />} label="DaFellow" kbd="⌘J" onClick={api.fellow.open} title="Tell DaFellow what to change in the selection (⌘J)" />
      <Fellow icon={<ListChecks size={19} />} label="Check brief" onClick={api.fellow.checkBrief} />
      {kind === 'docs' ? (
        <>
          <Fellow icon={<MagnifyingGlass size={19} />} label="Find evidence" onClick={api.fellow.findEvidence} />
          <Fellow icon={<Quotes size={19} />} label="Cite source" onClick={api.fellow.cite} />
        </>
      ) : (
        <>
          <Fellow icon={<MagicWand size={19} />} label="Redesign" onClick={api.fellow.design} />
          <Fellow icon={<NotePencil size={19} />} label="Write notes" onClick={api.fellow.notes} />
          <Fellow icon={<Timer size={19} />} label="Rehearse" onClick={api.fellow.rehearse} />
        </>
      )}
    </Group>
  );
}

const docRoles: Array<[TextRole, string]> = [['body', 'Body'], ['title', 'Title'], ['heading', 'Heading 1'], ['subheading', 'Heading 2'], ['quote', 'Quote'], ['lead', 'Lead'], ['label', 'Label'], ['stat', 'Number'], ['display', 'Display'], ['caption', 'Caption']];
const slideRoles: Array<[TextRole, string]> = [['title', 'Title'], ['heading', 'Heading'], ['body', 'Body'], ['label', 'Label'], ['stat', 'Number'], ['display', 'Display'], ['quote', 'Quote'], ['caption', 'Caption']];

/* ----------------------------------------------------------------- Docs */

function DocsHome({ api }: { api: RibbonApi }) {
  const on = api.selected?.type === 'text' && !api.selected.locked;
  return (
    <>
      <Clipboard api={api} />
      <Group label="Font">
        <Stack>
          <Row><FontControls api={api} /></Row>
          <Row>
            <MarkTools api={api} set={['bold', 'italic', 'underline', 'strike', 'subscript', 'superscript']} />
            <ColorTool api={api} kind="highlight" disabled={!on} />
            <ColorTool api={api} kind="color" disabled={!on} />
            <Tool icon={<Eraser size={17} />} label="Clear formatting" disabled={!on} onClick={api.text.clear} />
          </Row>
        </Stack>
      </Group>
      <Group label="Paragraph">
        <Stack>
          <Row>
            <Tool icon={<ListBullets size={17} />} label="Bulleted list" disabled={!on} onClick={() => api.text.list('bullet')} />
            <Tool icon={<ListNumbers size={17} />} label="Numbered list" disabled={!on} onClick={() => api.text.list('ordered')} />
            <Tool icon={<TextOutdent size={17} />} label="Decrease indent" disabled={!on || !api.editing} onClick={() => api.text.indent(-1)} />
            <Tool icon={<TextIndent size={17} />} label="Increase indent" disabled={!on || !api.editing} onClick={() => api.text.indent(1)} />
            <Drop value={`${(api.selected?.type === 'text' ? resolveTextStyle(api.selected, api.doc.theme).lineHeight : null) ?? '—'} lines`} width={104} title="Line spacing">
              {(close) => [1, 1.15, 1.3, 1.5, 2].map((v) => <MenuItem key={v} label={`${v}`} onClick={() => { close(); api.text.lineHeight(v); }} />)}
            </Drop>
          </Row>
          <Row>
            <AlignTools api={api} />
            <Tool icon={<LinkSimple size={17} />} label="Link" disabled={!api.hasTextSelection} onClick={api.text.link} />
          </Row>
        </Stack>
      </Group>
      <Group label="Styles" fold={styleFold(api, docRoles)}><StyleGallery api={api} roles={docRoles} /></Group>
      <DaFellow api={api} kind="docs" />
    </>
  );
}

function InsertBlocks({ api, kinds }: { api: RibbonApi; kinds: Array<[InsertKind, ReactNode, string]> }) {
  return <>{kinds.map(([k, icon, label]) => <Big key={k} icon={icon} label={label} onClick={() => api.insert(k)} />)}</>;
}

function ImagePicker({ api }: { api: RibbonApi }) {
  return (
    <label className="ek-big" title="Image" style={{ cursor: 'pointer' }}>
      <span className="ek-big-icon"><ImageIcon size={20} /></span>
      <span className="ek-big-label">Image</span>
      <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) api.pickImage(f); e.target.value = ''; }} />
    </label>
  );
}

function DocsInsert({ api }: { api: RibbonApi }) {
  return (
    <>
      <Group label="Text">
        <InsertBlocks api={api} kinds={[['text', <TextT size={20} key="a" />, 'Text'], ['heading', <TextHOne size={20} key="b" />, 'Heading'], ['label', <TextAa size={20} key="c" />, 'Label']]} />
      </Group>
      <Group label="Blocks">
        <InsertBlocks api={api} kinds={[['card', <Cards size={20} key="a" />, 'Card'], ['columns', <Columns size={20} key="b" />, 'Columns'], ['callout', <Notepad size={20} key="c" />, 'Callout'], ['divider', <Minus size={20} key="d" />, 'Divider']]} />
      </Group>
      <Group label="Media"><ImagePicker api={api} /></Group>
      <Group label="Pages"><Big icon={<PlusSquare size={20} />} label="New page" onClick={() => api.insert('page')} title="New page with the same header and footer" /></Group>
      <Group label="References"><Big icon={<Quotes size={20} />} label="Citation" onClick={api.refs.cite} /></Group>
      <DaFellow api={api} kind="docs" />
    </>
  );
}

function DocsLayout({ api }: { api: RibbonApi }) {
  const size = api.doc.size.width === 794 ? 'A4' : api.doc.size.width > api.doc.size.height ? 'Letter · landscape' : 'Letter';
  return (
    <>
      <Group label="Themes"><ThemeGallery api={api} /></Group>
      <Group label="Page setup">
        <Stack>
          <Drop label="Size" value={size} width={150}>
            {(close) => ([['letter', 'Letter'], ['a4', 'A4'], ['letter-landscape', 'Letter · landscape']] as const).map(([k, l]) => <MenuItem key={k} label={l} active={size === l} onClick={() => { close(); api.design.page(k); }} />)}
          </Drop>
          <Drop label="Margins" value="Page margins" width={150}>
            {(close) => ([[48, 'Narrow · 0.5 in'], [72, 'Normal · 0.75 in'], [96, 'Wide · 1 in']] as const).map(([px, l]) => <MenuItem key={px} label={l} onClick={() => { close(); api.design.margins(px); }} />)}
          </Drop>
        </Stack>
      </Group>
      <Group label="DaFellow" fellow>
        <Fellow icon={<MagicWand size={19} />} label="Design with DaFellow" onClick={api.fellow.design} title="Suggest a layout for the selection or page, as a proposal" />
      </Group>
    </>
  );
}

function DocsReferences({ api }: { api: RibbonApi }) {
  const style = api.doc.citeStyle ?? 'apa';
  return (
    <>
      <Group label="Citations">
        <Big icon={<Quotes size={20} />} label="Cite source" onClick={api.refs.cite} />
        <Big icon={<Books size={20} />} label="Reference list" onClick={api.refs.list} title="Insert or update the reference list" />
        <Drop label="Style" value={styleNames[style]} width={96}>
          {(close) => (['apa', 'mla'] as CiteStyle[]).map((s) => <MenuItem key={s} label={styleNames[s]} active={style === s} onClick={() => { close(); api.refs.style(s); }} />)}
        </Drop>
      </Group>
      <Group label="Sources">
        <Big icon={<CheckCircle size={20} />} label="Check citations" onClick={api.refs.check} />
        <Big icon={<FileText size={20} />} label="Library" onClick={api.refs.library} />
      </Group>
      <DaFellow api={api} kind="docs" />
    </>
  );
}

function DocsReview({ api }: { api: RibbonApi }) {
  return (
    <>
      <Group label="Check">
        <Big icon={<ListChecks size={20} />} label="Brief" onClick={() => api.view.setPanel('brief')} />
        <Big icon={<CheckCircle size={20} />} label={api.checks ? `Design · ${api.checks}` : 'Design'} onClick={() => api.view.setPanel('review')} />
      </Group>
      <Group label="Suggestions">
        <Big icon={<FellowGlyph size={20} />} label={api.suggestions ? `Review ${api.suggestions}` : 'None waiting'} disabled={!api.suggestions} onClick={() => api.view.setPanel('review')} />
        <Big icon={<ChatCircleText size={20} />} label="Add to DaFellow" disabled={!api.hasTextSelection || !api.fellow.canChat} title={api.fellow.canChat ? undefined : "DaFellow is not available here"} onClick={api.fellow.addToChat} />
      </Group>
      <DaFellow api={api} kind="docs" />
    </>
  );
}

function ViewTab({ api }: { api: RibbonApi }) {
  return (
    <>
      <Group label="Show">
        <Big icon={<Rows size={20} />} label="Outline" pressed={api.view.panel === 'outline'} onClick={() => api.view.setPanel(api.view.panel === 'outline' ? null : 'outline')} />
        <Big icon={<SidebarSimple size={20} />} label="Panel" pressed={!!api.view.panel} onClick={() => api.view.setPanel(api.view.panel ? null : 'brief')} />
        {api.slides && <Big icon={<NotePencil size={20} />} label="Notes" pressed={api.slide.notesOpen} onClick={api.slide.toggleNotes} />}
        <Big icon={<CornersOut size={20} />} label="Focus" pressed={api.view.focus} onClick={() => api.view.setFocus(!api.view.focus)} />
      </Group>
      <Group label="Zoom">
        <Big icon={<ArrowsOutLineHorizontal size={20} />} label="Fit" onClick={api.view.fit} />
        <Big icon={<MagnifyingGlassMinus size={20} />} label="Smaller" onClick={() => api.view.setZoom(api.view.zoom - 0.1)} />
        <Big icon={<MagnifyingGlassPlus size={20} />} label="Larger" onClick={() => api.view.setZoom(api.view.zoom + 0.1)} />
      </Group>
      {api.view.print && <Group label="Print"><Big icon={<Printer size={20} />} label="Print" onClick={api.view.print} /></Group>}
    </>
  );
}

/** Contextual tab for a selected block or slide object. */
function BlockTab({ api }: { api: RibbonApi }) {
  const node = api.selected;
  if (!node) return null;
  const locked = !!node.locked;
  const frame = node.type === 'frame' ? node : null;
  const layout = frame?.layout;
  const fill = typeof node.style.fill === 'string' ? node.style.fill : undefined;
  const width = node.style.width;
  const widthLabel = width === 'fill' ? 'Fill' : width === 'hug' ? 'Fit content' : typeof width === 'number' ? `${Math.round(width)} px` : typeof width === 'string' ? width : 'Auto';
  return (
    <>
      <Group label="Arrange">
        <Big icon={<ArrowUp size={20} />} label="Earlier" disabled={locked || !api.block.canMove.up} onClick={() => api.block.move(-1)} title="Move earlier (⌥↑)" />
        <Big icon={<ArrowDown size={20} />} label="Later" disabled={locked || !api.block.canMove.down} onClick={() => api.block.move(1)} title="Move later (⌥↓)" />
        <Big icon={<Copy size={20} />} label="Duplicate" disabled={locked || api.isPage} onClick={api.block.duplicate} title="Duplicate (⌘D)" />
        <Big icon={locked ? <LockOpen size={20} /> : <Lock size={20} />} label={locked ? 'Unlock' : 'Lock'} disabled={api.isPage} onClick={api.block.lock} />
        <Big icon={<Trash size={20} />} label="Delete" disabled={locked || api.isPage} onClick={api.block.remove} title="Delete (⌫)" />
      </Group>
      {layout && layout.type !== 'free' && !locked && (
        <Group label="Layout">
          <Stack>
            <Row>
              <Tool icon={<Rows size={17} />} label="Stack vertically" pressed={layout.type === 'stack' && layout.direction === 'vertical'} onClick={() => api.block.update({ layout: { type: 'stack', direction: 'vertical', gap: layout.gap } }, 'Layout')} />
              <Tool icon={<Columns size={17} />} label="Side by side" pressed={layout.type === 'stack' && layout.direction === 'horizontal'} onClick={() => api.block.update({ layout: { type: 'stack', direction: 'horizontal', gap: layout.gap } }, 'Layout')} />
              <Drop label="Gap" value={`${layout.gap}`} width={66}>
                {(close) => [0, 4, 8, 12, 16, 24, 32, 48].map((g) => <MenuItem key={g} label={`${g} px`} active={layout.gap === g} onClick={() => { close(); api.block.update({ layout: { gap: g } }, 'Spacing'); }} />)}
              </Drop>
            </Row>
            {!api.isPage && (
              <Row>
                <Drop label="Padding" value={`${node.style.padding?.[0] ?? 0}`} width={66}>
                  {(close) => [0, 8, 12, 16, 20, 28, 36].map((p) => <MenuItem key={p} label={`${p} px`} onClick={() => { close(); api.block.update({ style: { padding: p ? [p, p + 2, p, p + 2] : null } }, 'Padding'); }} />)}
                </Drop>
                <Drop label="Corners" value={`${node.style.radius ?? 0}`} width={66}>
                  {(close) => [0, 4, 8, 12, 20, 999].map((r) => <MenuItem key={r} label={r === 999 ? 'Round' : `${r} px`} onClick={() => { close(); api.block.update({ style: { radius: r || null } }, 'Corners'); }} />)}
                </Drop>
              </Row>
            )}
          </Stack>
        </Group>
      )}
      {!api.isPage && !locked && (
        <Group label="Size">
          <Stack>
            <Drop label="Width" value={widthLabel} width={112}>
              {(close) => ([['fill', 'Fill the space'], ['hug', 'Fit the content'], [null, 'Automatic']] as const).map(([v, l]) => <MenuItem key={l} label={l} onClick={() => { close(); api.block.update({ style: { width: v } }, 'Width'); }} />)}
            </Drop>
            <Drop label="Align" value={({ start: 'Start', center: 'Center', end: 'End', stretch: 'Stretch' } as Record<string, string>)[node.style.alignSelf ?? ''] ?? 'Auto'} width={112}>
              {(close) => ([[null, 'Auto'], ['start', 'Start'], ['center', 'Center'], ['end', 'End'], ['stretch', 'Stretch']] as const).map(([v, l]) => <MenuItem key={l} label={l} active={(node.style.alignSelf ?? null) === v} onClick={() => { close(); api.block.update({ style: { alignSelf: v } }, 'Align'); }} />)}
            </Drop>
          </Stack>
        </Group>
      )}
      {(frame || node.type === 'shape') && !locked && !api.isPage && (
        <Group label="Fill">
          <Drop value={<span className="ps-fill" style={{ background: fill?.startsWith('$') ? api.doc.theme.colors[fill.slice(1)] : fill ?? 'transparent' }} />} title="Fill">
            {(close) => <Swatches colors={api.doc.theme.colors} value={fill} allowNone onPick={(t) => { close(); api.block.update({ style: { fill: t } }, 'Fill'); }} />}
          </Drop>
        </Group>
      )}
      {node.type === 'graphic' && !locked && (
        <Group label="Color">
          <Drop value={<span className="ps-fill" style={{ borderRadius: '50%', background: node.tint?.startsWith('$') ? api.doc.theme.colors[node.tint.slice(1)] : node.tint ?? '#999' }} />} title="Color">
            {(close) => <Swatches colors={api.doc.theme.colors} value={node.tint} onPick={(t) => { close(); api.block.update({ tint: t }, 'Color'); }} />}
          </Drop>
        </Group>
      )}
      <DaFellow api={api} kind={api.slides ? 'slides' : 'docs'} />
    </>
  );
}

/* --------------------------------------------------------------- Slides */

function SlidesHome({ api }: { api: RibbonApi }) {
  const on = api.selected?.type === 'text' && !api.selected.locked;
  return (
    <>
      <Clipboard api={api} />
      <Group label="Slides">
        <Big icon={<PlusSquare size={20} />} label="New slide" onClick={api.slide.add} />
        <Stack>
          <Row>
            <Tool icon={<Copy size={17} />} label="Duplicate slide" onClick={api.slide.duplicate} />
            <Tool icon={<Trash size={17} />} label="Delete slide" onClick={api.slide.remove} disabled={api.doc.pages.length < 2} />
          </Row>
          <Row>
            <Tool icon={<EyeSlash size={17} />} label="Present from this slide" onClick={api.slide.present} />
            <Tool icon={<NotePencil size={17} />} label="Speaker notes" pressed={api.slide.notesOpen} onClick={api.slide.toggleNotes} />
          </Row>
        </Stack>
      </Group>
      <Group label="Font">
        <Stack>
          <Row><FontControls api={api} compact /></Row>
          <Row>
            <MarkTools api={api} set={['bold', 'italic', 'underline']} />
            <ColorTool api={api} kind="color" disabled={!on} />
            <AlignTools api={api} />
          </Row>
        </Stack>
      </Group>
      <Group label="Insert">
        <InsertBlocks api={api} kinds={[['text', <TextT size={20} key="a" />, 'Text box'], ['card', <Square size={20} key="b" />, 'Shape']]} />
        <ImagePicker api={api} />
      </Group>
      <DaFellow api={api} kind="slides" />
    </>
  );
}

function SlidesInsert({ api }: { api: RibbonApi }) {
  return (
    <>
      <Group label="Slides"><Big icon={<PlusSquare size={20} />} label="New slide" onClick={api.slide.add} /></Group>
      <Group label="Text">
        <InsertBlocks api={api} kinds={[['text', <TextT size={20} key="a" />, 'Text box'], ['heading', <TextHOne size={20} key="b" />, 'Heading'], ['label', <TextAa size={20} key="c" />, 'Label']]} />
      </Group>
      <Group label="Shapes">
        <InsertBlocks api={api} kinds={[['card', <Cards size={20} key="a" />, 'Card'], ['callout', <Notepad size={20} key="b" />, 'Callout'], ['divider', <Minus size={20} key="c" />, 'Line']]} />
      </Group>
      <Group label="Media"><ImagePicker api={api} /></Group>
      <DaFellow api={api} kind="slides" />
    </>
  );
}

function SlidesDesign({ api }: { api: RibbonApi }) {
  return (
    <>
      <Group label="Themes"><ThemeGallery api={api} /></Group>
      <Group label="Styles" fold={styleFold(api, slideRoles)}><StyleGallery api={api} roles={slideRoles} /></Group>
      <Group label="DaFellow" fellow>
        <Fellow icon={<MagicWand size={19} />} label="Redesign" onClick={api.fellow.design} title="Suggest a better layout for this slide, as a proposal" />
      </Group>
    </>
  );
}

/* ------------------------------------------------------------- assembly */

export function ribbonFor(api: RibbonApi, tab: string): ReactNode {
  if (tab === 'block') return <BlockTab api={api} />;
  if (api.slides) {
    if (tab === 'insert') return <SlidesInsert api={api} />;
    if (tab === 'design') return <SlidesDesign api={api} />;
    if (tab === 'view') return <ViewTab api={api} />;
    return <SlidesHome api={api} />;
  }
  if (tab === 'insert') return <DocsInsert api={api} />;
  if (tab === 'layout') return <DocsLayout api={api} />;
  if (tab === 'references') return <DocsReferences api={api} />;
  if (tab === 'review') return <DocsReview api={api} />;
  if (tab === 'view') return <ViewTab api={api} />;
  return <DocsHome api={api} />;
}

export function tabsFor(api: RibbonApi): ShellTab[] {
  const base: ShellTab[] = api.slides
    ? [{ id: 'home', label: 'Home' }, { id: 'insert', label: 'Insert' }, { id: 'design', label: 'Design' }, { id: 'view', label: 'View' }]
    : [{ id: 'home', label: 'Home' }, { id: 'insert', label: 'Insert' }, { id: 'layout', label: 'Layout' }, { id: 'references', label: 'References' }, { id: 'review', label: 'Review' }, { id: 'view', label: 'View' }];
  const showBlock = !!api.selected && !api.editing && api.selected.type !== 'text';
  return showBlock ? [...base, { id: 'block', label: api.isPage ? (api.slides ? 'Slide' : 'Page') : 'Shape', contextual: true }] : base;
}

/** One-row toolbar for the collapsed ribbon (design.pen "ribbon collapsed"). */
export function CompactBar({ api }: { api: RibbonApi }) {
  const on = api.selected?.type === 'text' && !api.selected.locked;
  const role = api.selected?.type === 'text' ? api.selected.role : null;
  const roles = api.slides ? slideRoles : docRoles;
  return (
    <>
      <Tool icon={<ArrowCounterClockwise size={17} />} label="Undo" onClick={api.history.undo} disabled={!api.history.canUndo} />
      <Tool icon={<ArrowClockwise size={17} />} label="Redo" onClick={api.history.redo} disabled={!api.history.canRedo} />
      <span className="ek-sep" />
      <Drop value={roles.find(([r]) => r === role)?.[1] ?? 'Style'} width={112} title="Text style">
        {(close) => roles.map(([r, l]) => <MenuItem key={r} label={l} active={role === r} onClick={() => { close(); api.text.role(r); }} />)}
      </Drop>
      <FontControls api={api} compact />
      <span className="ek-sep" />
      <MarkTools api={api} set={['bold', 'italic', 'underline']} />
      <ColorTool api={api} kind="color" disabled={!on} />
      <ColorTool api={api} kind="highlight" disabled={!on} />
      <span className="ek-sep" />
      <Tool icon={<ListBullets size={17} />} label="Bulleted list" disabled={!on} onClick={() => api.text.list('bullet')} />
      <Tool icon={<ListNumbers size={17} />} label="Numbered list" disabled={!on} onClick={() => api.text.list('ordered')} />
      <Tool icon={<TextAlignLeft size={17} />} label="Align left" disabled={!on} onClick={() => api.text.align('left')} />
      <Tool icon={<LinkSimple size={17} />} label="Link" disabled={!api.hasTextSelection} onClick={api.text.link} />
      <span className="ek-sep" />
      {api.slides ? <Tool icon={<Play size={17} />} label="Present" onClick={api.slide.present} /> : <Tool icon={<Quotes size={17} />} label="Cite source" onClick={api.refs.cite} />}
      <Tool icon={<ChatCircleText size={17} />} label="Add to DaFellow" disabled={!api.hasTextSelection || !api.fellow.canChat} title={api.fellow.canChat ? undefined : "DaFellow is not available here"} onClick={api.fellow.addToChat} />
    </>
  );
}

/** Every ribbon command, for ⌘K. */
export function commandsFor(api: RibbonApi): Command[] {
  const c = (id: string, label: string, group: string, run: () => void, keys?: string): Command => (keys ? { id, label, group, run, keys } : { id, label, group, run });
  const list: Command[] = [
    c('undo', 'Undo', 'Edit', api.history.undo, '⌘Z'), c('redo', 'Redo', 'Edit', api.history.redo, '⇧⌘Z'),
    c('bold', 'Bold', 'Font', () => api.text.toggle('bold'), '⌘B'), c('italic', 'Italic', 'Font', () => api.text.toggle('italic'), '⌘I'),
    c('underline', 'Underline', 'Font', () => api.text.toggle('underline'), '⌘U'), c('clear', 'Clear formatting', 'Font', api.text.clear),
    c('bullets', 'Bulleted list', 'Paragraph', () => api.text.list('bullet')), c('numbers', 'Numbered list', 'Paragraph', () => api.text.list('ordered')),
    c('i-text', 'Insert text', 'Insert', () => api.insert('text')), c('i-heading', 'Insert heading', 'Insert', () => api.insert('heading')),
    c('i-card', 'Insert card', 'Insert', () => api.insert('card')), c('i-columns', 'Insert columns', 'Insert', () => api.insert('columns')),
    c('i-callout', 'Insert callout', 'Insert', () => api.insert('callout')), c('i-divider', 'Insert divider', 'Insert', () => api.insert('divider')),
    c('brief', 'Check against the brief', 'DaFellow', api.fellow.checkBrief), c('fellow', 'Tell DaFellow…', 'DaFellow', api.fellow.open, '⌘J'),
    c('design', api.slides ? 'Redesign this slide' : 'Design with DaFellow', 'DaFellow', api.fellow.design),
    c('outline', 'Show outline', 'View', () => api.view.setPanel('outline')), c('focus', 'Focus mode', 'View', () => api.view.setFocus(!api.view.focus)),
    c('fit', 'Fit to width', 'View', api.view.fit), ...(api.view.print ? [c('print', 'Print', 'View', api.view.print)] : []),
    ...builtinThemes.map((t) => c(`theme-${t.name}`, `Theme: ${t.name}`, 'Design', () => api.design.theme(t))),
  ];
  if (api.slides) list.push(c('new-slide', 'New slide', 'Slides', api.slide.add), c('present', 'Present', 'Slides', api.slide.present), c('rehearse', 'Rehearse with timer', 'Slides', api.fellow.rehearse), c('notes', 'Speaker notes', 'Slides', api.slide.toggleNotes));
  else list.push(
    c('cite', 'Cite source', 'References', api.refs.cite), c('ref-list', 'Insert reference list', 'References', api.refs.list), c('check-cites', 'Check citations', 'References', api.refs.check),
    c('apa', 'Citation style: APA 7', 'References', () => api.refs.style('apa')), c('mla', 'Citation style: MLA 9', 'References', () => api.refs.style('mla')),
    c('page', 'New page', 'Insert', () => api.insert('page')), c('evidence', 'Find evidence for the selection', 'DaFellow', api.fellow.findEvidence),
  );
  return list;
}
