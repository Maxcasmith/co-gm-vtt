// The printable character sheet: a classic D&D-style layout drawn with PdfDoc. Page 1 is the fixed sheet
// (abilities, saves, skills, combat, proficiencies); the rest flows — weapons, inventory, coins, spells,
// features, backstory — onto as many pages as it needs. Every number comes from the same code the in-game
// sheet reads (characterSheet/sheetNumbers.ts and shared), so the two always agree. Current and temporary
// HP are left blank for pencil.
//
// To restyle: colours and fonts are the constants below; each block is its own function.
import type { Character, Item, Spell } from "shared";
import {
  characterClasses, characterDamageResistances, characterLanguages, classLabel, flattenInventory, characterSenses, HIT_DICE, isContainer, isWeapon,
  speedFt, spellSlotTable, weaponPropertyLabels,
} from "shared";
import { STAT_NAMES } from "../character-creation/srd.ts";
import { mod, modNum } from "../characterSheet/helpers.tsx";
import {
  armorTrainingLabel, featureGroups, passiveScore, profBonus, saveLines, SENSE_LABEL, signed, skillLines, STAT_KEYS, toolList,
  weaponTrainingLabel,
} from "../characterSheet/sheetNumbers.ts";
import { PdfDoc, type PdfFont, type Rgb } from "./PdfDoc.ts";

export interface CharacterSheetPdfInput {
  /** The character as it is now (GET /party/:charId — carries maxHp). */
  character: Character;
  /** Armour Class as the sheet shows it (calcACBreakdown, with any spell holding it up). */
  ac: number;
  /** The character's learned spells, full entries (GET /api/spells filtered to character.spells). */
  spells: Spell[];
  /** portrait.jpg's bytes, when there is one. */
  portrait?: Uint8Array | undefined;
}

// ── Theme ─────────────────────────────────────────────────────────────────────
const INK: Rgb = [0.12, 0.1, 0.09];
const RED: Rgb = [0.48, 0.09, 0.08];
const MUTED: Rgb = [0.4, 0.36, 0.32];
const PARCHMENT: Rgb = [0.98, 0.96, 0.9];
const RULE: Rgb = [0.55, 0.45, 0.38];

const M = 30; // page margin
const GAP = 8;

type Doc = PdfDoc;

/** A titled, parchment-filled box. Returns the y its body starts at. */
function box(doc: Doc, x: number, y: number, w: number, h: number, title?: string): number {
  doc.rect(x, y, w, h, { fill: PARCHMENT, stroke: RULE, lineWidth: 0.8 });
  if (!title) return y + 6;
  doc.text(title.toUpperCase(), x + w / 2, y + 4, { size: 7, font: "bold", color: RED, align: "center" });
  return y + 15;
}

function label(doc: Doc, text: string, x: number, y: number, align: "left" | "center" | "right" = "left") {
  doc.text(text.toUpperCase(), x, y, { size: 6.5, font: "bold", color: MUTED, align });
}

/** A proficiency dot: filled when proficient, filled with a ring when expert. */
function dot(doc: Doc, x: number, y: number, proficient: boolean, expert = false) {
  doc.circle(x, y, 2.6, { stroke: INK, fill: proficient ? INK : null, lineWidth: 0.6 });
  if (expert) doc.circle(x, y, 4, { stroke: INK, lineWidth: 0.5 });
}

// ── Page 1 ────────────────────────────────────────────────────────────────────

function header(doc: Doc, c: Character, portrait: Uint8Array | undefined) {
  const right = doc.width - M;
  const pSize = 84;
  const textW = right - M - pSize - GAP;
  doc.text(c.name, M, M, { size: 24, font: "heading", color: RED, maxWidth: textW });
  const species = c.subspecies ? `${c.subspecies} ${c.species}` : c.species;
  doc.text(`${classLabel(c)} · ${species} · ${c.background}`, M, M + 32, { size: 10.5, color: INK, maxWidth: textW });
  const facts = [`Level ${c.level ?? 1}`, `XP ${(c.xp ?? 0).toLocaleString()}`, ...(c.gender ? [cap(c.gender)] : [])];
  doc.text(facts.join("     "), M, M + 50, { size: 9, color: MUTED });
  doc.rect(right - pSize, M, pSize, pSize, { fill: PARCHMENT, stroke: RULE });
  if (portrait) doc.jpeg(portrait, right - pSize + 2, M + 2, pSize - 4, pSize - 4);
  doc.line(M, M + pSize + 6, right, M + pSize + 6, { stroke: RED, lineWidth: 1.4 });
}

function abilities(doc: Doc, c: Character, x: number, y: number, w: number): number {
  const h = 66;
  STAT_KEYS.forEach((key, i) => {
    const top = y + i * (h + 6);
    doc.rect(x, top, w, h, { fill: PARCHMENT, stroke: RULE, lineWidth: 0.8 });
    label(doc, STAT_NAMES[i]!, x + w / 2, top + 5, "center");
    doc.text(mod(c.stats[key]), x + w / 2, top + 16, { size: 22, font: "heading", color: INK, align: "center" });
    doc.rect(x + w / 2 - 16, top + h - 20, 32, 14, { fill: [1, 1, 1], stroke: RULE, lineWidth: 0.6 });
    doc.text(String(c.stats[key]), x + w / 2, top + h - 18, { size: 10, font: "bold", color: INK, align: "center" });
  });
  return y + 6 * (h + 6) - 6;
}

function combat(doc: Doc, c: Character, ac: number, x: number, y: number, w: number): number {
  const cells: [string, string][] = [
    ["Armour Class", String(ac)],
    ["Initiative", signed(modNum(c.stats.dex) + (c.initiativeBonus ?? 0))],
    ["Speed", `${speedFt(c)} ft`],
    ["Proficiency", signed(profBonus(c))],
  ];
  const cw = (w - 3 * 5) / 4;
  cells.forEach(([name, value], i) => {
    const cx = x + i * (cw + 5);
    doc.rect(cx, y, cw, 46, { fill: PARCHMENT, stroke: RULE, lineWidth: 0.8 });
    doc.text(value, cx + cw / 2, y + 7, { size: 17, font: "heading", color: INK, align: "center" });
    doc.text(name.toUpperCase(), cx + cw / 2, y + 29, { size: 5.8, font: "bold", color: MUTED, align: "center", maxWidth: cw - 4 });
  });
  y += 46 + GAP;

  // Hit points — max filled in, current and temporary left for pencil.
  const maxHp = c.maxHp ?? (HIT_DICE[c.class] ?? 8) + modNum(c.stats.con);
  const body = box(doc, x, y, w, 62, "Hit Points");
  const third = w / 3;
  [["Maximum", String(maxHp)], ["Current", ""], ["Temporary", ""]].forEach(([name, value], i) => {
    const cx = x + third * i + third / 2;
    if (value) doc.text(value, cx, body + 4, { size: 18, font: "heading", color: INK, align: "center" });
    else doc.line(cx - third / 2 + 10, body + 26, cx + third / 2 - 10, body + 26, { stroke: RULE, lineWidth: 0.6 });
    label(doc, name!, cx, body + 32, "center");
  });
  y += 62 + GAP;

  // Hit dice and death saves.
  const half = (w - GAP) / 2;
  const hitDice = characterClasses(c).map((cl) => `${cl.level}d${HIT_DICE[cl.class] ?? 8}`).join(" + ");
  const hdBody = box(doc, x, y, half, 50, "Hit Dice");
  // Shrinks to fit a multiclass's "1d10 + 1d6 + 1d12".
  const hdSize = Math.min(13, (13 * (half - 10)) / doc.textWidth(hitDice, 13, "heading"));
  doc.text(hitDice, x + half / 2, hdBody + 6 + (13 - hdSize) / 2, { size: hdSize, font: "heading", color: INK, align: "center" });
  const dsBody = box(doc, x + half + GAP, y, half, 50, "Death Saves");
  [["Successes", dsBody + 4], ["Failures", dsBody + 19]].forEach(([name, rowY]) => {
    label(doc, name as string, x + half + GAP + 8, rowY as number);
    for (let i = 0; i < 3; i++) doc.circle(x + half + GAP + half - 38 + i * 12, (rowY as number) + 3.5, 3.6, { stroke: INK, lineWidth: 0.6 });
  });
  y += 50 + GAP;

  // Saving throws.
  const saves = saveLines(c);
  const sBody = box(doc, x, y, w, 15 + saves.length * 13 + 4, "Saving Throws");
  saves.forEach((s, i) => {
    const ry = sBody + i * 13;
    dot(doc, x + 10, ry + 4.5, s.proficient);
    doc.text(signed(s.bonus), x + 34, ry, { size: 9, font: "bold", color: INK, align: "right" });
    doc.text(s.name, x + 40, ry, { size: 9, color: INK });
  });
  y += 15 + saves.length * 13 + 4 + GAP;

  // Senses.
  const senses = [
    ...characterSenses(c).map((s) => `${SENSE_LABEL[s.kind]} ${s.rangeFt} ft`),
    `Passive Perception ${passiveScore(skillLines(c), "Perception")}`,
    `Passive Insight ${passiveScore(skillLines(c), "Insight")}`,
  ];
  const seBody = box(doc, x, y, w, 15 + senses.length * 12 + 4, "Senses");
  senses.forEach((line, i) => doc.text(line, x + 10, seBody + i * 12, { size: 9, color: INK }));
  return y + 15 + senses.length * 12 + 4;
}

function skills(doc: Doc, c: Character, x: number, y: number, w: number): number {
  const lines = skillLines(c);
  const h = 15 + lines.length * 13 + 8;
  const body = box(doc, x, y, w, h, "Skills");
  lines.forEach((s, i) => {
    const ry = body + i * 13;
    dot(doc, x + 10, ry + 4.5, s.proficient, s.expert);
    doc.text(signed(s.bonus), x + 36, ry, { size: 9, font: "bold", color: INK, align: "right" });
    doc.text(s.name, x + 42, ry, { size: 9, color: INK });
    doc.text(s.stat, x + w - 8, ry, { size: 7, color: MUTED, align: "right" });
  });
  dot(doc, x + w / 2 - 52, y + h - 7, true);
  label(doc, "proficient", x + w / 2 - 46, y + h - 10);
  dot(doc, x + w / 2 + 12, y + h - 7, true, true);
  label(doc, "expertise", x + w / 2 + 19, y + h - 10);
  return y + h;
}

function training(doc: Doc, c: Character, x: number, y: number, w: number, bottom: number) {
  const rows: [string, string][] = [
    ["Weapons", weaponTrainingLabel(c)],
    ["Armour", armorTrainingLabel(c)],
    ["Tools", toolList(c).join(", ") || "None"],
    ["Languages", characterLanguages(c).join(", ") || "None"],
    ["Resistances", characterDamageResistances(c).join(", ") || "None"],
  ];
  let ry = box(doc, x, y, w, bottom - y, "Proficiencies & Training");
  for (const [name, value] of rows) {
    label(doc, name, x + 10, ry);
    ry = doc.text(value, x + 10, ry + 9, { size: 8.5, color: INK, maxWidth: w - 20 }) + 5;
  }
}

/** Ruled lines for pencil, filling the rest of page 1. */
function notes(doc: Doc, y: number) {
  const bottom = doc.height - M;
  if (bottom - y < 40) return;
  const body = box(doc, M, y, doc.width - 2 * M, bottom - y, "Notes");
  for (let ly = body + 16; ly < bottom - 6; ly += 16) doc.line(M + 10, ly, doc.width - M - 10, ly, { stroke: RULE, lineWidth: 0.3 });
}

// ── Flowing pages ─────────────────────────────────────────────────────────────

/** Writes top-to-bottom, starting a new page whenever the next piece won't fit. */
class Flow {
  y = M;
  readonly doc: Doc;
  constructor(doc: Doc) { this.doc = doc; }

  private get bottom() { return this.doc.height - M; }
  private get width() { return this.doc.width - 2 * M; }

  room(h: number) {
    if (this.y + h > this.bottom) { this.doc.addPage(); this.y = M; }
  }

  heading(text: string) {
    this.room(48);
    this.y += 6;
    this.doc.text(text, M, this.y, { size: 15, font: "heading", color: RED });
    this.y += 19;
    this.doc.line(M, this.y, M + this.width, this.y, { stroke: RED, lineWidth: 1 });
    this.y += 7;
  }

  /** Wrapped text, broken across pages line by line. */
  para(text: string, { size = 8.5, font = "regular" as PdfFont, color = INK, indent = 0, after = 3 } = {}) {
    if (!text) return;
    const lh = size * 1.25;
    for (const line of this.doc.wrap(text, this.width - indent, size, font)) {
      this.room(lh);
      this.doc.text(line, M + indent, this.y, { size, font, color });
      this.y += lh;
    }
    this.y += after;
  }

  /** A bold name with a muted note to its right, kept with the first line under it. */
  entry(name: string, note?: string, indent = 0) {
    this.room(26);
    this.doc.text(name, M + indent, this.y, { size: 9.5, font: "bold", color: INK });
    if (note) this.doc.text(note, M + this.width, this.y + 1, { size: 7.5, color: MUTED, align: "right" });
    this.y += 12;
  }

  /** Columns of plain text, one row. */
  row(cells: string[], widths: number[], { font = "regular" as PdfFont, color = INK, size = 8.5 } = {}) {
    this.room(size * 1.6);
    let cx = M;
    cells.forEach((cell, i) => {
      this.doc.text(cell, cx, this.y, { size, font, color, maxWidth: widths[i]! - 4 });
      cx += widths[i]!;
    });
    this.y += size * 1.6;
  }

  rule() {
    this.doc.line(M, this.y - 3, M + this.width, this.y - 3, { stroke: RULE, lineWidth: 0.4 });
  }
}

function weapons(flow: Flow, c: Character) {
  const all = flattenInventory(c.inventory ?? []).filter(isWeapon);
  if (!all.length) return;
  const held = new Set([c.equipment?.mainHand, c.equipment?.offHand].filter(Boolean));
  flow.heading("Weapons");
  const widths = [130, 80, 70, 200, 55];
  flow.row(["Name", "Damage", "Type", "Properties", "Mastery"], widths, { font: "bold", color: MUTED, size: 7.5 });
  for (const w of all) {
    const bonus = (w.attackBonus ?? 0) > 0 ? ` +${w.attackBonus}` : "";
    flow.row([
      `${w.name}${bonus}${held.has(w.id) ? " (held)" : ""}`,
      `${w.damage}${bonus}`,
      w.damageType,
      weaponPropertyLabels(w).map((p) => p.label).join(", "),
      w.mastery ?? "",
    ], widths);
    flow.rule();
  }
}

/** Every item, containers' contents right after their container, indented by depth. */
function allItems(items: Item[], depth = 0): (Item & { depth: number })[] {
  return items.flatMap((i) => [{ ...i, depth }, ...(isContainer(i) ? allItems(i.contents, depth + 1) : [])]);
}

function inventory(flow: Flow, c: Character) {
  flow.heading("Inventory");
  const items = allItems(c.inventory ?? []);
  const worn = new Set([c.equipment?.body, c.equipment?.mainHand, c.equipment?.offHand].filter(Boolean));
  if (!items.length) flow.para("Nothing carried.", { color: MUTED });
  for (const item of items) {
    const weight = item.weight ? `${Math.round(item.weight * item.quantity * 10) / 10} lb` : "";
    flow.row([
      `${"    ".repeat(item.depth)}${item.name}${worn.has(item.id) ? " (equipped)" : ""}`,
      item.quantity > 1 ? `×${item.quantity}` : "",
      weight,
    ], [395, 70, 70]);
    flow.rule();
  }
  flow.y += 6;
  const coins: [string, number | undefined][] = [
    ["Platinum", c.platinum], ["Gold", c.gold], ["Electrum", c.electrum], ["Silver", c.silver], ["Bronze", c.bronze],
  ];
  flow.row(coins.map(([name]) => name.toUpperCase()), coins.map(() => 107), { font: "bold", color: MUTED, size: 7 });
  flow.row(coins.map(([, n]) => String(n ?? 0)), coins.map(() => 107), { font: "bold", size: 12 });
}

function spells(flow: Flow, c: Character, list: Spell[]) {
  if (!list.length) return;
  flow.heading("Spells");
  const table = spellSlotTable(c);
  // Slots as empty boxes to tick off in pencil.
  const pools = [
    ...table.slots.map((n, i) => ({ name: `${ordinal(i + 1)} level`, count: n })),
    ...(table.pact ? [{ name: `Pact (${ordinal(table.pact.level)})`, count: table.pact.count }] : []),
  ].filter((p) => p.count > 0);
  if (pools.length) {
    flow.room(16 * pools.length + 18);
    flow.para("SPELL SLOTS", { size: 8, font: "bold", color: RED, after: 3 });
    for (const pool of pools) {
      flow.doc.text(pool.name, M, flow.y, { size: 9, color: INK });
      for (let i = 0; i < pool.count; i++) flow.doc.rect(M + 80 + i * 14, flow.y, 9, 9, { stroke: INK, lineWidth: 0.6 });
      flow.y += 14;
    }
    flow.y += 6;
  }
  const sorted = [...list].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
  for (const s of sorted) {
    const source = c.spellSources?.[s.name];
    flow.entry(s.name, `${s.levelLabel === "Cantrip" ? "Cantrip" : `${s.levelLabel}-level`} ${s.school}${s.isRitual ? " (ritual)" : ""}${source && source !== c.class ? ` · ${source}` : ""}`);
    flow.para(`${s.castingTime} · ${s.range} · ${s.components} · ${s.duration}`, { size: 7.5, font: "italic", color: MUTED, after: 1 });
    flow.para(s.text);
    if (s.atHigherLevels) flow.para(`At higher levels: ${s.atHigherLevels}`, { after: 6 });
    else flow.y += 3;
  }
}

function features(flow: Flow, c: Character) {
  const groups = featureGroups(c);
  if (!groups.length) return;
  flow.heading("Features & Traits");
  for (const g of groups) {
    flow.room(40);
    flow.para(g.title.toUpperCase(), { size: 8, font: "bold", color: RED, after: 4 });
    for (const f of g.features) {
      flow.entry(f.name, [f.meta, f.uses ? `${f.uses} uses` : ""].filter(Boolean).join(" · "));
      flow.para(f.description, { after: f.chosen.length ? 1 : 5 });
      if (f.chosen.length) flow.para(`Chosen: ${f.chosen.join(", ")}`, { font: "bold", after: 5 });
    }
  }
}

function story(flow: Flow, c: Character) {
  if (!c.appearance && !c.backstory) return;
  flow.heading("Appearance & Backstory");
  if (c.appearance) flow.para(c.appearance, { size: 9, after: 8 });
  if (c.backstory) flow.para(c.backstory, { size: 9 });
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ordinal = (n: number) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;

export function characterSheetPdf({ character: c, ac, spells: spellList, portrait }: CharacterSheetPdfInput): Blob {
  const doc = new PdfDoc();
  header(doc, c, portrait);

  const top = M + 84 + 16;
  const abilityW = 84;
  const midX = M + abilityW + GAP;
  const midW = 200;
  const rightX = midX + midW + GAP;
  const rightW = doc.width - M - rightX;
  const abilitiesBottom = abilities(doc, c, M, top, abilityW);
  const combatBottom = combat(doc, c, ac, midX, top, midW);
  const skillsBottom = skills(doc, c, rightX, top, rightW);
  const columnsBottom = Math.max(abilitiesBottom, combatBottom, skillsBottom + 150);
  training(doc, c, rightX, skillsBottom + GAP, rightW, columnsBottom);
  notes(doc, columnsBottom + GAP);

  doc.addPage();
  const flow = new Flow(doc);
  weapons(flow, c);
  inventory(flow, c);
  spells(flow, c, spellList);
  features(flow, c);
  story(flow, c);
  return doc.toBlob();
}
