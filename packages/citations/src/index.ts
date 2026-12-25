import { z } from 'zod';

/* ----------------------------------------------------------------- records */

const nameSchema = z.union([
  z.strictObject({ family: z.string().min(1).max(120), given: z.string().max(120).optional() }),
  z.strictObject({ literal: z.string().min(1).max(200) }),
]);
const dateSchema = z.strictObject({ year: z.number().int().min(1).max(3000).optional(), month: z.number().int().min(1).max(12).optional(), day: z.number().int().min(1).max(31).optional() });

export const referenceTypes = ['article-journal', 'book', 'chapter', 'webpage', 'report', 'lecture', 'document'] as const;

/** A bibliographic record (CSL-JSON subset). Bibliographic identity, not evidence. */
export const referenceSchema = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  type: z.enum(referenceTypes),
  title: z.string().min(1).max(500),
  author: z.array(nameSchema).max(50).optional(),
  issued: dateSchema.optional(),
  containerTitle: z.string().max(300).optional(),
  publisher: z.string().max(200).optional(),
  volume: z.string().max(20).optional(),
  issue: z.string().max(20).optional(),
  page: z.string().max(40).optional(),
  url: z.string().max(2000).regex(/^https?:\/\//).optional(),
  doi: z.string().max(200).regex(/^10\.\d{4,9}\/\S+$/).optional(),
  /** When the reference is a course source, its identity in the host (evidence lives there). */
  courseSource: z.strictObject({ id: z.string().max(500), version: z.string().max(160) }).optional(),
});
export type Reference = z.infer<typeof referenceSchema>;
export type Name = z.infer<typeof nameSchema>;

export const citeStyles = ['apa', 'mla'] as const;
export type CiteStyle = (typeof citeStyles)[number];
export const styleNames: Record<CiteStyle, string> = { apa: 'APA 7', mla: 'MLA 9' };

/** A styled run, so callers can render italics (titles, journals) without HTML. */
export type Run = { text: string; italic?: boolean };

/* ------------------------------------------------------------- formatting */

const family = (n: Name) => ('literal' in n ? n.literal : n.family);
const initials = (given?: string) =>
  (given ?? '')
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((g) => `${g[0]!.toUpperCase()}.`)
    .join(' ');
const year = (r: Reference) => (r.issued?.year ? String(r.issued.year) : 'n.d.');
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const shortTitle = (t: string) => {
  const words = t.split(/\s+/);
  return words.length > 4 ? `${words.slice(0, 4).join(' ')}…` : t;
};
const titleIsItalic = (r: Reference) => ['book', 'report', 'webpage', 'document', 'lecture'].includes(r.type);
const sentence = (s: string) => (/[.?!]$/.test(s) ? s : `${s}.`);

/** In-text citation. `locator` is a page or section ("12", "pp. 4–5", "slide 9"). */
export function inText(r: Reference | undefined, style: CiteStyle, locator = ''): string {
  if (!r) return style === 'apa' ? '(Source missing)' : '(Source missing)';
  const a = r.author ?? [];
  const loc = locator.trim();
  if (style === 'apa') {
    const who = !a.length ? `“${shortTitle(r.title)}”` : a.length === 1 ? family(a[0]!) : a.length === 2 ? `${family(a[0]!)} & ${family(a[1]!)}` : `${family(a[0]!)} et al.`;
    const at = loc ? `, ${/^\d/.test(loc) ? (loc.includes('–') || loc.includes('-') ? `pp. ${loc}` : `p. ${loc}`) : loc}` : '';
    return `(${who}, ${year(r)}${at})`;
  }
  const who = !a.length ? `“${shortTitle(r.title)}”` : a.length === 1 ? family(a[0]!) : a.length === 2 ? `${family(a[0]!)} and ${family(a[1]!)}` : `${family(a[0]!)} et al.`;
  return `(${who}${loc ? ` ${loc}` : ''})`;
}

function apaAuthors(a: Name[]): string {
  const one = (n: Name) => ('literal' in n ? n.literal : `${n.family}${n.given ? `, ${initials(n.given)}` : ''}`);
  if (a.length === 1) return one(a[0]!);
  if (a.length <= 20) return `${a.slice(0, -1).map(one).join(', ')}, & ${one(a[a.length - 1]!)}`;
  return `${a.slice(0, 19).map(one).join(', ')}, … ${one(a[a.length - 1]!)}`;
}
function mlaAuthors(a: Name[]): string {
  const first = a[0]!;
  const lead = 'literal' in first ? first.literal : `${first.family}${first.given ? `, ${first.given}` : ''}`;
  if (a.length === 1) return lead;
  if (a.length === 2) {
    const b = a[1]!;
    return `${lead}, and ${'literal' in b ? b.literal : `${b.given ? `${b.given} ` : ''}${b.family}`}`;
  }
  return `${lead}, et al`;
}
const link = (r: Reference) => (r.doi ? `https://doi.org/${r.doi}` : r.url ?? '');

/** One bibliography entry as styled runs. */
export function entry(r: Reference, style: CiteStyle): Run[] {
  const runs: Run[] = [];
  const push = (text: string, italic = false) => text && runs.push(italic ? { text, italic } : { text });
  const a = r.author ?? [];
  if (style === 'apa') {
    const date = r.issued?.year ? `(${r.issued.year}${r.type === 'webpage' && r.issued.month ? `, ${months[r.issued.month - 1]}${r.issued.day ? ` ${r.issued.day}` : ''}` : ''}). ` : '(n.d.). ';
    if (a.length) push(`${sentence(apaAuthors(a))} ${date}`);
    if (titleIsItalic(r)) push(sentence(r.title), true);
    else push(sentence(r.title));
    if (!a.length) push(` ${date.trim()}`);
    if (r.type === 'article-journal' && r.containerTitle) {
      push(' ');
      push(r.containerTitle + (r.volume ? `, ${r.volume}` : ''), true);
      push(`${r.issue ? `(${r.issue})` : ''}${r.page ? `, ${r.page}` : ''}.`);
    } else if (r.containerTitle) push(` ${sentence(r.containerTitle)}`);
    if (r.publisher && r.type !== 'article-journal') push(` ${sentence(r.publisher)}`);
    const l = link(r);
    if (l) push(` ${l}`);
    return runs;
  }
  if (a.length) push(`${sentence(mlaAuthors(a))} `);
  if (titleIsItalic(r)) push(sentence(r.title), true);
  else push(`“${sentence(r.title)}”`);
  const tail: string[] = [];
  if (r.containerTitle) {
    push(' ');
    push(r.containerTitle, true);
    tail.push('');
  }
  const bits = [r.volume && `vol. ${r.volume}`, r.issue && `no. ${r.issue}`, r.publisher, r.issued?.year && String(r.issued.year), r.page && `pp. ${r.page}`].filter(Boolean) as string[];
  if (bits.length) push(`${r.containerTitle ? ', ' : ' '}${bits.join(', ')}.`);
  else if (r.containerTitle) push('.');
  const l = link(r).replace(/^https?:\/\//, '');
  if (l) push(` ${l}.`);
  return runs;
}

const sortKey = (r: Reference) => `${r.author?.length ? family(r.author[0]!) : r.title}`.toLowerCase().replace(/^(the|a|an)\s+/, '');

/** Sorted bibliography for the given references. */
export function bibliography(refs: Reference[], style: CiteStyle): Run[][] {
  return [...refs].sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || year(a).localeCompare(year(b))).map((r) => entry(r, style));
}
export const bibliographyHeading: Record<CiteStyle, string> = { apa: 'References', mla: 'Works Cited' };

export const runsText = (runs: Run[]) => runs.map((r) => r.text).join('');

/* -------------------------------------------------------------------- input */

/** Turn a pasted DOI / DOI URL into a bare DOI, or null. */
export function parseDoi(input: string): string | null {
  const m = input.trim().match(/(?:doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)$/i);
  return m ? m[1]!.replace(/[.,;]$/, '') : null;
}

/** "Lastname, Given; Other, Name" or "Given Last, Given Last" → names. */
export function parseAuthors(input: string): Name[] {
  const parts = input.split(input.includes(';') ? ';' : /\s+(?:and|&)\s+|,\s*(?=[A-Z][a-z]+\s+[A-Z])/).map((p) => p.trim()).filter(Boolean);
  return parts.map((p) => {
    if (p.includes(',')) {
      const [fam, giv] = p.split(',').map((x) => x.trim());
      return giv ? { family: fam!, given: giv } : { family: fam! };
    }
    const words = p.split(/\s+/);
    if (words.length === 1) return { literal: p };
    if (/^(the|apple|google|statistics|government|university|world)\b/i.test(p) || words.length > 3) return { literal: p };
    return { family: words[words.length - 1]!, given: words.slice(0, -1).join(' ') };
  });
}

export function newReferenceId() {
  return `r${Math.random().toString(36).slice(2, 9)}`;
}
