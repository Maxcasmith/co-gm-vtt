import type { ChronicleBlock, ChronicleRef, ChronicleSection, ChronicleText } from 'shared';

// The Chronicle's reading of the markdown the game writes (entity parts, triage notes): frontmatter into facts and
// lists, `## Heading` runs into sections, `- ` lines into lists, the rest into paragraphs, and `[[...]]` links into
// page links. Only what these files use: not a markdown renderer.

/** Finds the page a `[[...]]` link names (a slug, or `NPC:Name`-style), or null when nothing on file matches. */
export type LinkResolver = (target: string) => ChronicleRef | null;

const LINK = /\[\[([^\]]+)\]\]/g;
/** Longer than this, a `##` line reads as prose, not a section title. */
const MAX_TITLE = 60;
/** Bold and italic marks, and inline code ticks, dropped from text shown as plain words. */
const plain = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/(^|\s)\*([^*\s][^*]*)\*/g, '$1$2').replace(/`([^`]+)`/g, '$1');

/** A line of text with its `[[...]]` links made page links (an unresolved one stays as its words). */
export function linkText(line: string, resolve: LinkResolver): ChronicleText {
  const out: ChronicleText = [];
  let at = 0;
  for (const m of line.matchAll(LINK)) {
    if (m.index! > at) out.push(plain(line.slice(at, m.index)));
    const ref = resolve(m[1]!.trim());
    out.push(ref ?? m[1]!.replace(/^[A-Za-z]+:/, '').trim());
    at = m.index! + m[0].length;
  }
  if (at < line.length) out.push(plain(line.slice(at)));
  // Neighbouring plain runs joined, so the client draws one string, not many.
  return out.reduce<ChronicleText>((acc, part) => {
    const last = acc[acc.length - 1];
    if (typeof part === 'string' && typeof last === 'string') acc[acc.length - 1] = last + part;
    else acc.push(part);
    return acc;
  }, []).filter(p => p !== '');
}

/** Lines into paragraphs (blank-line separated) and lists (`- ` / `* ` lines). Headings inside are kept as a bold-less
 * paragraph: sections split on `## ` before this. */
export function toBlocks(lines: string[], resolve: LinkResolver): ChronicleBlock[] {
  const blocks: ChronicleBlock[] = [];
  let para: string[] = [];
  let list: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'paragraph', text: linkText(para.join(' '), resolve) });
    if (list.length) blocks.push({ type: 'list', items: list.map(i => linkText(i, resolve)) });
    para = [];
    list = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (!line) { flush(); continue; }
    if (item) { if (para.length) flush(); list.push(item[1]!); continue; }
    if (list.length) flush();
    para.push(line.replace(/^#+\s*/, ''));
  }
  flush();
  return blocks;
}

/** A markdown body into sections: before the first `## ` heading under `lead`, then one per heading. Empty ones dropped. */
export function toSections(body: string, lead: string, resolve: LinkResolver): ChronicleSection[] {
  const sections: ChronicleSection[] = [];
  let title = lead;
  let lines: string[] = [];
  const flush = () => {
    const blocks = toBlocks(lines, resolve);
    if (blocks.length) sections.push({ title, blocks });
  };
  for (const line of body.split('\n')) {
    // A heading is a short line; a long `###` line is prose the model marked up, kept as a paragraph.
    const heading = /^#{1,3}\s+(.+)$/.exec(line.trim());
    if (heading && !line.trim().startsWith('# ') && heading[1]!.trim().length <= MAX_TITLE) { flush(); title = heading[1]!.trim(); lines = []; continue; }
    if (line.trim().startsWith('# ')) continue; // the file's own title: the page has it
    lines.push(line);
  }
  flush();
  return sections;
}

export interface Frontmatter {
  /** `key: value` lines at the top level. */
  scalars: Array<[string, string]>;
  /** `key:` followed by `- item` lines; an item of `field: value` lines reads as its values joined. */
  lists: Array<[string, string[]]>;
  /** The body after the closing `---`. */
  body: string;
}

const unquote = (s: string) => s.trim().replace(/^["'](.*)["']$/, '$1');

/** The `---` block at the top of a triage-written file, read loosely (the model writes it). No block: all body. */
export function readFrontmatter(md: string): Frontmatter {
  const m = /^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/.exec(md.trimStart());
  if (!m) return { scalars: [], lists: [], body: md };
  const scalars: Array<[string, string]> = [];
  const lists: Array<[string, string[]]> = [];
  let current: [string, string[]] | null = null;
  let item: string[] | null = null;
  const endItem = () => { if (current && item?.length) current[1].push(item.join(' — ')); item = null; };
  for (const line of m[1]!.split('\n')) {
    const top = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (top) {
      endItem();
      if (top[2]!.trim() && top[2]!.trim() !== '[]') { scalars.push([top[1]!, unquote(top[2]!)]); current = null; }
      else { current = [top[1]!, []]; lists.push(current); }
      continue;
    }
    const dash = /^\s+-\s*(.*)$/.exec(line);
    if (dash && current) {
      endItem();
      item = [];
      const field = /^[\w-]+:\s*(.*)$/.exec(dash[1]!);
      const value = field ? field[1]! : dash[1]!;
      if (unquote(value)) item.push(unquote(value));
      continue;
    }
    const cont = /^\s+[\w-]+:\s*(.*)$/.exec(line);
    if (cont && item && unquote(cont[1]!) && !/^\[\]$/.test(cont[1]!.trim())) item.push(unquote(cont[1]!));
  }
  endItem();
  return { scalars, lists: lists.filter(([, items]) => items.length), body: md.trimStart().slice(m[0].length) };
}

/** `**Label:** value` lines (a profile's facts; several on a line split by `|`), and the profile's other lines. A link in
 * a value reads as the page's name. */
export function readProfile(md: string, resolve: LinkResolver): { facts: Array<[string, string]>; rest: string } {
  const facts: Array<[string, string]> = [];
  const rest: string[] = [];
  const value = (v: string) => plain(v.replace(LINK, (_, target: string) => resolve(target.trim())?.name ?? target.replace(/^[A-Za-z]+:/, '').trim())).trim();
  for (const line of md.split('\n')) {
    const parts = line.trim().split(/\s+\|\s+/).map(p => /^\*\*([^*]+?):\*\*\s*(.*)$/.exec(p));
    if (parts.length && parts.every(Boolean)) {
      for (const f of parts) if (value(f![2]!)) facts.push([f![1]!.trim(), value(f![2]!)]);
    } else rest.push(line);
  }
  return { facts, rest: rest.join('\n') };
}

/** Frontmatter keys shown as a label: `unknowing_progress` → "Unknowing progress". */
export const labelOf = (key: string) => {
  const words = key.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
