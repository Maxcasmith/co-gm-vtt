import type { GmFactionForm, GmNpcForm, GmPlaceForm } from 'shared';

// The profile text of an NPC, a place and a faction — written by the world passes (worldGenCore.ts) and the GM's world
// editors (docs/CO-GM.md, chunk 3) through the same renderers, and read back into the editor's form by the parsers.
// A parser never drops a line: what its form has no field for goes to `extra` / `dmNotes` and is written back as it was.

const link = (slug: string) => `[[${slug}]]`;
const unlink = (v: string) => v.replace(/^\[\[(.*)\]\]$/, '$1');

/** A line of `**Label:** value` pairs joined by ` | `, as a map — or null when any part isn't one. */
function labelled(line: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const seg of line.split(/ \| (?=\*\*[^*]+:\*\*)/)) {
    const m = /^\*\*([^*]+):\*\*\s?(.*)$/.exec(seg);
    if (!m) return null;
    out.set(m[1]!, m[2]!);
  }
  return out;
}

/** The title, and the lines after it (blank ones dropped). */
function split(md: string): { name: string; lines: string[] } {
  const all = md.split(/\r?\n/);
  const head = all.findIndex(l => l.startsWith('# '));
  return { name: head >= 0 ? all[head]!.slice(2).trim() : '', lines: all.slice(head + 1) };
}

/** Lines whose labels are all ones `take` wants and hasn't had yet go to `take`; the rest come back verbatim. */
function sortLines(lines: string[], fields: Record<string, string>, take: (label: string, value: string) => void): string[] {
  const seen = new Set<string>();
  const rest: string[] = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const pairs = labelled(line);
    if (pairs && [...pairs.keys()].every(k => k in fields && !seen.has(k))) {
      for (const [k, v] of pairs) { seen.add(k); take(k, v); }
    } else rest.push(line);
  }
  return rest;
}
const block = (lines: string[]) => (lines.length ? `${lines.join('\n')}\n` : '');

export function renderNpcProfile(n: GmNpcForm): string {
  const cross = n.crossFactionTie ? `\n**Cross-faction tie:** ${n.crossFactionTie}` : '';
  const found = n.foundAt ? `**Found at:** ${link(n.foundAt)}\n` : '';
  return `# ${n.name}\n\n**Role:** ${n.role} | **Race:** ${n.race} | **Gender:** ${n.gender} | **Occupation:** ${n.occupation}\n${found}\n`
    + `**Personality:** ${n.personality}\n**Motivation:** ${n.motivation}\n**Secret:** ${n.secret}\n**Faction:** ${n.faction}${cross}\n${n.extra}`;
}

const NPC_LABELS: Record<string, keyof GmNpcForm> = {
  Role: 'role', Race: 'race', Gender: 'gender', Occupation: 'occupation', 'Found at': 'foundAt', Personality: 'personality',
  Motivation: 'motivation', Secret: 'secret', Faction: 'faction', 'Cross-faction tie': 'crossFactionTie',
};
export function parseNpcProfile(md: string): GmNpcForm {
  const { name, lines } = split(md);
  const form: GmNpcForm = { name, role: '', race: '', gender: '', occupation: '', foundAt: '', personality: '', motivation: '', secret: '', faction: '', crossFactionTie: '', extra: '' };
  const rest = sortLines(lines, NPC_LABELS, (k, v) => {
    const f = NPC_LABELS[k]!;
    (form as unknown as Record<string, string>)[f] = f === 'foundAt' ? unlink(v) : v;
  });
  return { ...form, extra: block(rest) };
}

export function renderPlaceProfile(p: GmPlaceForm): string {
  const kind = p.kind ? `**Kind:** ${p.kind}${p.in ? ` | **In:** ${link(p.in)}` : ''}\n` : p.in ? `**In:** ${link(p.in)}\n` : '';
  const people = p.people.length ? `**People here:** ${p.people.map(link).join(', ')}\n` : '';
  return `# ${p.name}\n\n${p.description}\n\n## DM Notes\n${kind}${p.dmNotes}\n${people}`;
}

export function parsePlaceProfile(md: string): GmPlaceForm {
  const { name, lines } = split(md);
  const at = lines.findIndex(l => l.trim() === '## DM Notes');
  const form: GmPlaceForm = { name, description: (at >= 0 ? lines.slice(0, at) : lines).join('\n').trim(), kind: '', in: '', people: [], dmNotes: '' };
  const notes: string[] = [];
  let placed = false;
  let peopled = false;
  for (const line of at >= 0 ? lines.slice(at + 1) : []) {
    if (!line.trim()) continue;
    const kind = /^\*\*Kind:\*\* ([^|]*?)(?: \| \*\*In:\*\* \[\[([^\]]*)\]\])?$/.exec(line);
    const inOnly = /^\*\*In:\*\* \[\[([^\]]*)\]\]$/.exec(line);
    const people = /^\*\*People here:\*\* (.*)$/.exec(line);
    if (!placed && kind) { placed = true; form.kind = kind[1]!.trim(); form.in = kind[2] ?? ''; }
    else if (!placed && inOnly) { placed = true; form.in = inOnly[1]!; }
    else if (!peopled && people) { peopled = true; form.people = [...people[1]!.matchAll(/\[\[([^\]]+)\]\]/g)].map(m => m[1]!); }
    else notes.push(line);
  }
  return { ...form, dmNotes: notes.join('\n') };
}

export function renderFactionProfile(f: GmFactionForm): string {
  const seat = f.seat ? `**Seat:** ${link(f.seat)}` : '';
  const where = f.region ? `**Region:** ${link(f.region)}${seat ? ` | ${seat}` : ''}\n` : seat ? `${seat}\n` : '';
  return `# ${f.name}\n\n${f.description}\n\n${where}**Goals:** ${f.goals}\n**Methods:** ${f.methods}\n${f.extra}`;
}

const FACTION_LABELS: Record<string, keyof GmFactionForm> = { Region: 'region', Seat: 'seat', Goals: 'goals', Methods: 'methods' };
export function parseFactionProfile(md: string): GmFactionForm {
  const { name, lines } = split(md);
  const first = lines.findIndex(l => labelled(l) !== null);
  const head = first >= 0 ? lines.slice(0, first) : lines;
  const form: GmFactionForm = { name, description: head.join('\n').trim(), region: '', seat: '', goals: '', methods: '', extra: '' };
  const rest = sortLines(first >= 0 ? lines.slice(first) : [], FACTION_LABELS, (k, v) => {
    const f = FACTION_LABELS[k]!;
    (form as unknown as Record<string, string>)[f] = f === 'region' || f === 'seat' ? unlink(v) : v;
  });
  return { ...form, extra: block(rest) };
}
