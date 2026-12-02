import type { BossBuild, BossWeakness, Character, DamageContext, PartyMeasure, Spell } from 'shared';
import { spellSlotTable, CURSED_BLOOD, hasOriginFeat, overwhelmingStrike, proficientSaves, ladderSpellNames, entryDesign, itemWards, workingDesigns, XP_THRESHOLDS, activeMastery, averageDpr, calcACBreakdown, characterClasses, attacksPerAction, critThreshold, featurePick, hasFeature, hasFightingStyle, huntersPrey, isWeapon, martialArtsDie, monkLevel, monkMartialArtsActive, resolveSpellDamageDice, resourceMax, knownMetamagic, statMod, wandCorePerk, wandCoreSpellBonus } from 'shared';
import { findSpell } from '@/routes/spells.ts';
import { calcMaxHp } from '@/combat/dice.ts';
import { SPELL_DAMAGE_BONUSES } from '@/combat/stateEngine/hooks/SpellDamageBonusHook.ts';
import { averageDamage } from '@/combat/ai/planEvaluator.ts';

/**
 * A boss bought for the party that reached it (Max, 2026-10-22). The party's XP sets a pool of points; every brick a
 * boss is made of — HP, AC, to-hit, damage, a resistance, an action, a set piece, a setback with its moveset — has a
 * price, and the nth of a brick costs base × n^k, so stacking one thing gets dear and the boss comes out rounded.
 *
 * Stats are bought in the party's own units (an HP unit is a share of their damage, AC starts where they hit it on 11+),
 * so a level 20 boss has the shape of a level 1 boss, scaled; the pool's growth goes on features instead. Calibrated on
 * the 10-question checklist (experiments/boss-build): 200/200 across levels 1-20 for four heroes.
 */

// ── The party ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Rage's damage bonus by Barbarian level (2024 PHB table). */
const rageDamage = (lvl: number) => (lvl >= 16 ? 4 : lvl >= 9 ? 3 : 2);
/** A real average is trusted once it has this many turns behind it (Scores: turnsTaken). */
const REAL_DPR_TURNS = 20;
/** About how often a hero's attacks land — turns a real average (hits only) back into "if every attack hit". */
const TYPICAL_HIT = 0.6;
/** How often a Cleave finds a second creature beside the first. ponytail: a guess — boss rooms with adds run higher; measure from Scores if bosses feel off. */
const CLEAVE_CHANCE = 0.5;

/** A spell holding their AC up all adventuring day (Mage Armor's 8 hours): cast before the first door, so they meet
 * every fight in it — the budget reads the AC they really have (a wizard at 16, not 13). */
const DAY_LONG_SECS = 8 * 3600;
function dayLongAc(c: Character) {
  return (c.spells ?? []).map(n => findSpell(n)).flatMap(s => (s?.combat?.hooks ?? [])
    .filter(h => h.type === 'acOverride' && h.baseValue !== undefined && h.duration?.until === 'gameTime' && (h.duration.gameSecs ?? 0) >= DAY_LONG_SECS)
    .map(h => ({ source: s!.name, set: h.baseValue! + wandCorePerk(c, s!.school, 'acBonus'), ...(h.requiresUnarmored ? { unarmored: true } : {}) })));
}

/** The best a damage cantrip they know does in one cast, at their level, and its type. */
function bestCantrip(c: Character): { avg: number; type: string; ability: number; school: string } | undefined {
  const known = [...new Set([...(c.spells ?? []), ...ladderSpellNames(c)])].map(n => findSpell(n)).filter((s): s is Spell => !!s && s.level === 0 && !!s.combat);
  let best: { avg: number; type: string; ability: number; school: string } | undefined;
  for (const s of known) {
    // Its damage effect, wherever its combat meta keeps it (on a hit, on a failed save).
    const effects = Object.values(s.combat!).flatMap(v => (Array.isArray(v) ? v : [])).filter((e): e is { type: string; scaling?: never; damageType?: string } => e?.type === 'damage');
    const damage = effects.find(e => e.scaling);
    if (!damage) continue;
    const ability = Math.max(statMod(c.stats.int), statMod(c.stats.wis), statMod(c.stats.cha));
    const dice = resolveSpellDamageDice(damage.scaling, c.level ?? 1, 0, ability);
    // Elemental Affinity, Potent Spellcasting: the flat spell-damage bonuses combat adds (SpellDamageBonusHook).
    const flat = SPELL_DAMAGE_BONUSES.filter(b => b.applies(c)).reduce((sum, b) => sum + Math.max(0, b.bonus(c, s, { damageType: damage.damageType } as DamageContext)), 0);
    const avg = (dice ? averageDamage(dice) : 0) + flat;
    if (!best || avg > best.avg) best = { avg, type: damage.damageType ?? 'Force', ability, school: s.school };
  }
  return best;
}

/** A levelled spell's damage at `slot`, in "if every attack hit" terms: an attack roll as rolled, a save as its odds (half the
 * time it fails; a half-on-a-save spell still lands a quarter), an automatic hit (Magic Missile) as if it always hit. Every
 * damage effect it carries (Ice Storm's two) counts; one target. */
function spellAverage(s: Spell, c: Character, slot: number, ability: number): number {
  const m = s.combat!;
  const raw = (m.onHit ?? []).filter(e => e.type === 'damage' && e.scaling).reduce((t, e) => t + averageDamage(resolveSpellDamageDice(e.scaling, c.level ?? 1, slot, ability) ?? e.scaling!.base), 0);
  if (!raw) return 0;
  if (m.resolution === 'save') return raw * (m.save?.halfOnSave ? 0.75 : 0.5) / TYPICAL_HIT;
  return m.autoHit || m.resolution === 'auto' ? raw / TYPICAL_HIT : raw;
}

/** What a caster's slots add to a round: over a fight's five rounds they spend their five best slots on their best damage
 * spell for each, in place of the turn's usual blow (`usual`). shortcut: one target, and only a spell's own damage — an area's
 * other creatures, a lingering hazard's later ticks and a summon's swings aren't counted; count them if casters outpace bosses. */
function slotSpells(c: Character, usual: number): number {
  const known = [...new Set(c.spells ?? [])].map(n => findSpell(n)).filter((s): s is Spell => !!s && s.level > 0 && !!s.combat?.onHit?.some(e => e.type === 'damage'));
  if (!known.length) return 0;
  const ability = Math.max(statMod(c.stats.int), statMod(c.stats.wis), statMod(c.stats.cha));
  const table = spellSlotTable(c);
  const slots = [...table.slots.flatMap((n, i) => Array<number>(n).fill(i + 1)), ...Array<number>(table.pact?.count ?? 0).fill(table.pact?.level ?? 0)];
  const gains = slots.map(slot => Math.max(0, ...known.filter(s => s.level <= slot).map(s => spellAverage(s, c, slot, ability))) - usual).filter(g => g > 0);
  return gains.sort((a, b) => b - a).slice(0, 5).reduce((t, g) => t + g, 0) / 5;
}

/**
 * One hero as the boss budget reads them — only what combat runs today: their best weapon (its listed die, Strength or
 * Dexterity, its magic, its runes, Dueling, Rage, a mastered Graze or Cleave), or their best damage cantrip at their level, plus
 * Sneak Attack, Frenzy, Improved Critical, Sacred Weapon's to-hit, Hunter's Prey, Potent Cantrip, Elemental Affinity, Potent Spellcasting, Divine Strike, Primal Strike, Brutal Strike, Radiant Strikes, a monk's bonus strike, Flurry of Blows, Quivering Palm and Holy Nimbus, Extra Attack, Action Surge, Quickened Spell's second cantrip, and the five best levelled damage spells their slots buy over a fight; a held wand's core shifts the cantrip's to-hit (and the Dragon Horn's damage). Not anything combat doesn't do yet — a boss priced for damage the party can't deal
 * isn't fair. (CLAUDE.md: when combat gains a feature, count it here.)
 */
export function measureHero(c: Character) {
  const prof = c.proficiencyBonus ?? 2;
  const str = statMod(c.stats.str), dex = statMod(c.stats.dex);
  const classes = characterClasses(c);
  const levelIn = (name: string) => classes.find(k => k.class === name)?.level ?? 0;
  const offHand = c.inventory?.find(i => i.id === c.equipment?.offHand);
  const weapons = (c.inventory ?? []).filter(isWeapon);
  const swings = weapons.map(w => {
    const melee = w.range <= 10;
    const mod = !melee || w.isFinesse ? Math.max(str, dex) : str;
    const dueling = hasFightingStyle(c, 'Dueling') && melee && !(offHand && isWeapon(offHand));
    const rage = levelIn('Barbarian') && melee && mod === str ? rageDamage(levelIn('Barbarian')) : 0;
    const mastery = activeMastery(c, w);
    // Graze lands on the misses, Cleave's extra swing (no ability modifier) when a second creature stands close — both
    // put in "if every attack hit" terms, like the rest of this.
    const graze = mastery === 'Graze' ? Math.max(0, mod) * (1 - TYPICAL_HIT) / TYPICAL_HIT : 0;
    // Each rune's on-hit dice ride every hit (RuneDamageHook) — Cleave's swing is a hit too — once the weapon's attuned if
    // the rune asks (counted for every weapon carried: the best one is the one they'd swing). So do worn magic items'
    // (MagicItemHitHook).
    const ownOnHit = (w.runes ?? []).map(entryDesign).filter(d => d && (!d.parts.some(p => p.kind === 'attunement') || (c.attuned ?? []).includes(w.id))).flatMap(d => d!.parts);
    const wornOnHit = workingDesigns(c).filter(d => d.slot === undefined).flatMap(d => d.design.parts);
    const runes = [...ownOnHit, ...wornOnHit].reduce((sum, p) => sum + (p.kind === 'onHit' ? averageDamage(p.dice) : 0), 0);
    // Improved / Superior Critical: the extra faces that crit (19, or 18-19) double the weapon's dice — in "if every
    // attack hit" terms like the rest. A natural 20's own crit isn't counted for anyone.
    const wideCrit = averageDamage(w.damage) * (20 - critThreshold(c)) / 20 / TYPICAL_HIT;
    const cleave = mastery === 'Cleave' && melee ? (averageDamage(w.damage) + (w.attackBonus ?? 0) + runes) * TYPICAL_HIT * CLEAVE_CHANCE : 0;
    // Extra Attack (Thirsting Blade with the pact weapon): every hit's worth again per attack; Cleave stays once a turn.
    // Radiant Strikes (Paladin 11): 1d8 on every Melee weapon hit.
    const radiant = melee && hasFeature(c, 'Radiant Strikes') ? 4.5 : 0;
    // Boon of Irresistible Offense — Overwhelming Strike: the raised score on a natural 20 (1 attack in 20), in hit terms.
    const overwhelming = overwhelmingStrike(c) / 20 / TYPICAL_HIT;
    const oneHit = averageDamage(w.damage) + mod + (w.attackBonus ?? 0) + runes + (dueling ? 2 : 0) + rage + graze + wideCrit + radiant + overwhelming;
    return {
      avg: oneHit * attacksPerAction(c, w.id) + cleave, oneHit,
      // Sacred Weapon (Devotion): Charisma on a Melee weapon's attack rolls for the fight (a Channel Divinity use).
      hit: mod + prof + (w.attackBonus ?? 0) + (hasFightingStyle(c, 'Archery') && !melee ? 2 : 0) + (melee && hasFeature(c, 'Sacred Weapon') ? Math.max(1, statMod(c.stats.cha)) : 0),
      type: w.damageType ?? 'Bludgeoning', sneaky: !melee || !!w.isFinesse, strong: melee && mod === str,
    };
  });
  // Cursed Blood's werewolf claws (homebrew Origin feat): 1d6 + the better of Str/Dex, every attack of the Action plus
  // the Bonus Action's (both add the modifier — combatAttack.ts). Counted as a swing they'd pick when it's their best.
  if (hasOriginFeat(c, CURSED_BLOOD)) {
    const clawHit = 3.5 + Math.max(str, dex);
    swings.push({ avg: clawHit * (attacksPerAction(c) + 1), oneHit: clawHit, hit: Math.max(str, dex) + prof, type: 'Slashing', sneaky: true, strong: str >= dex });
  }
  const cantrip = bestCantrip(c);
  const monk = monkLevel(c);
  const monkUnarmed = !!monk && monkMartialArtsActive(c);
  const unarmed = monkUnarmed ? averageDamage(martialArtsDie(monk)) + Math.max(str, dex) : 1 + str;
  const weapon = swings.sort((a, b) => b.avg - a.avg)[0];
  // Potent Cantrip (Evoker): a miss or a made save still takes half — like Graze, in "if every attack hit" terms.
  const potent = cantrip && hasFeature(c, 'Potent Cantrip') ? cantrip.avg * 0.5 * (1 - TYPICAL_HIT) / TYPICAL_HIT : 0;
  // No weapon: Unarmed Strikes — a monk's Martial Arts die and better of Str/Dex, every attack of the action.
  const strikes = weapon ?? { avg: unarmed * attacksPerAction(c), hit: (monkUnarmed ? Math.max(str, dex) : str) + prof, type: 'Bludgeoning', sneaky: false, strong: !monkUnarmed || str >= dex };
  const best = cantrip && cantrip.avg + potent > strikes.avg ? { avg: cantrip.avg + potent + wandCorePerk(c, cantrip.school, 'damageBonus'), hit: cantrip.ability + prof + wandCoreSpellBonus(c, cantrip.school), type: cantrip.type, sneaky: false, strong: false } : strikes;
  const rogue = levelIn('Rogue');
  const sneak = rogue && best.sneaky ? 3.5 * Math.ceil(rogue / 2) : 0;
  // Frenzy: once a turn, Rage Damage's worth of d6s on a Strength hit (a Berserker rages and swings recklessly).
  const frenzy = best.strong && hasFeature(c, 'Frenzy') ? 3.5 * rageDamage(levelIn('Barbarian')) : 0;
  // Hunter's Prey: Colossus Slayer's 1d8 once a turn (the target's nearly always hurt), or Horde Breaker's extra swing
  // when a second creature stands beside the first (Cleave's odds).
  const withWeapon = !!weapon && best === weapon;
  const prey = !withWeapon ? 0 : huntersPrey(c, 'Colossus Slayer') ? 4.5 : huntersPrey(c, 'Horde Breaker') ? weapon.oneHit * CLEAVE_CHANCE : 0;
  const strike = monkUnarmed ? unarmed : 0;
  // Divine Strike (Cleric 7) / Primal Strike (Druid 7): 1d8 once a turn on a weapon hit.
  // Improved Blessed Strikes (Cleric 14) / Improved Elemental Fury (Druid 15): the die becomes 2d8.
  const blessed = !withWeapon ? 0 : featurePick(c, 'Blessed Strikes', 'Divine Strike') ? (hasFeature(c, 'Improved Blessed Strikes') ? 9 : 4.5) : featurePick(c, 'Elemental Fury', 'Primal Strike') ? (hasFeature(c, 'Improved Elemental Fury') ? 9 : 4.5) : 0;
  // Brutal Strike (Barbarian 9): 1d10 once a turn on a Reckless Strength hit, for the Advantage given up on it.
  const brutal = withWeapon && best.strong && hasFeature(c, 'Brutal Strike') ? (levelIn('Barbarian') >= 17 ? 11 : 5.5) : 0; // 2d10 at 17
  // Flurry of Blows: each Focus Point makes that bonus strike two, a fight's 4-6 rounds over (the pool is back each Short Rest).
  const flurry = strike * Math.min(resourceMax(c, 'focusPoints'), 5) / 5;
  // Action Surge: one more action's swing per use, spread over a fight's 4-6 rounds (its pool is back each Short Rest).
  const surge = resourceMax(c, 'actionSurge') * best.avg / 5;
  // Quickened Spell: a second cantrip as the Bonus Action for every 2 Sorcery Points, a fight's 4-6 rounds over.
  const quickened = cantrip && knownMetamagic(c).includes('Quickened Spell') ? cantrip.avg * Math.floor(resourceMax(c, 'sorceryPoints') / 2) / 5 : 0;
  // Quivering Palm (Open Hand 17): 10d12 Force once a fight, a Con save for half (about three-quarters of it on average) —
  // in "if every attack hit" terms, over a fight's five rounds.
  const quivering = hasFeature(c, 'Quivering Palm') ? 10 * 6.5 * 0.75 / TYPICAL_HIT / 5 : 0;
  // Holy Nimbus (Devotion 20): Cha + Proficiency Bonus Radiant to an enemy starting its turn in the aura — the fight long, no
  // roll, so in hit terms; one enemy counted.
  const nimbus = hasFeature(c, 'Holy Nimbus') ? Math.max(0, statMod(c.stats.cha) + prof) / TYPICAL_HIT : 0;
  // A caster's slots: their five best levelled damage spells over the fight (Fireball, Cone of Cold…).
  const spells = slotSpells(c, best.avg);
  let dpr = best.avg + sneak + frenzy + prey + blessed + brutal + strike + flurry + surge + quickened + quivering + nimbus + spells;
  // ponytail: a 50/50 blend once their real average has REAL_DPR_TURNS turns behind it — a level-up shows in the sheet
  // half at once and in the real half slowly; weight by turns since the last change if that lag matters.
  const real = averageDpr(c);
  if (real !== undefined && (c.turnsTaken ?? 0) >= REAL_DPR_TURNS) dpr = (dpr + real / TYPICAL_HIT) / 2;
  const saves: readonly string[] = proficientSaves(c);
  const save = (['dex', 'con', 'wis'] as const).reduce((t, k) => t + statMod(c.stats[k]) + (saves.includes(k) ? prof : 0), 0) / 3;
  // Wards worn (WardHook): each cuts its dice off every blow of its type.
  const wards: Record<string, number> = {};
  for (const ward of itemWards(c)) {
    const type = ward.damageType.toLowerCase();
    wards[type] = (wards[type] ?? 0) + averageDamage(ward.dice);
  }
  return { hp: c.maxHp ?? calcMaxHp(c), ac: calcACBreakdown(c, dayLongAc(c)).total, hit: best.hit, save, dpr, type: best.type, wards };
}

/** What the party's wards cut off one blow of `type` (WardHook) — added to a blow's dice when they're fitted, so wards
 * are paid for like AC, by bosses (bossKit) and every other fight (encounterBuild). */
export const wardCut = (wards: Record<string, number> | undefined, type: string | undefined): number =>
  (type && wards?.[type.toLowerCase()]) || 0;

/** The party that reached the boss, measured: totals for HP and damage, averages for the rest. */
export function measureParty(chars: Character[]): PartyMeasure {
  const heroes = chars.map(measureHero);
  const n = Math.max(1, heroes.length);
  const avg = (k: 'hp' | 'ac' | 'hit' | 'save') => heroes.reduce((t, h) => t + h[k], 0) / n;
  const dpr = heroes.reduce((t, h) => t + h.dpr, 0);
  const damageTypes: Record<string, number> = {};
  for (const h of heroes) damageTypes[h.type] = (damageTypes[h.type] ?? 0) + (dpr ? h.dpr / dpr : 1 / n);
  // The average hero's ward against each type: a blow lands on one hero, whoever it is.
  const wards: Record<string, number> = {};
  for (const [type, cut] of heroes.flatMap(h => Object.entries(h.wards))) wards[type] = (wards[type] ?? 0) + cut / n;
  return { size: heroes.length, hp: avg('hp') * n, heroHp: avg('hp'), ac: avg('ac'), hit: avg('hit'), save: avg('save'), dpr, damageTypes, wards };
}

// ── The pool ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** XP past level 20 — one step on from the last threshold, so a level 20 party's pool still grows past level 19's. */
const PAST_TWENTY = 405000;
/** How hard the pool compresses the party's XP: thresholds roughly triple a level, the party's strength doesn't. */
const POOL_CURVE = 0.35;


/** Each hero's XP for their next level, compressed, summed: a level 1 hero brings 300, four of them 1200. Compressed per
 * hero, so the pool grows with the party's size in step — compressing the sum gave two heroes three-quarters of four's. */
export function poolFor(levels: number[]): number {
  return Math.round(levels.reduce((t, l) => t + 300 * ((l >= 20 ? PAST_TWENTY : XP_THRESHOLDS[Math.max(1, l)]!) / 300) ** POOL_CURVE, 0));
}

// ── The bricks ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type Brick = 'hp' | 'ac' | 'hit' | 'dmg' | 'resist' | 'action' | 'setpiece' | 'setback' | 'legendary' | 'lres' | 'lair';
/** base and k price the nth unit at base × n^k; value is what one is worth to the boss; cap is the most it can have.
 * A setback comes with the moveset it moves to (combat/setback.ts: one per setback). A legendary action point is cheaper
 * the bigger the party (`perHero`: × 4 / their size) — more turns between its own to spend points in, the one-boss-
 * against-many correction. Tuning knobs. */
export const BRICKS: Record<Brick, { base: number; k: number; value: number; cap?: number; stat?: true; perHero?: true; legendary?: true }> = {
  hp: { base: 2, k: 1.45, value: 1.1, stat: true },
  ac: { base: 10, k: 1.9, value: 1.28, stat: true },
  hit: { base: 10, k: 1.9, value: 1.26, stat: true },
  dmg: { base: 12, k: 1.6, value: 1.76, stat: true },
  resist: { base: 80, k: 2.5, value: 1.4, cap: 2, stat: true },
  action: { base: 150, k: 2.0, value: 5.0, cap: 3 },
  setpiece: { base: 260, k: 1.9, value: 7.0, cap: 3 },
  setback: { base: 380, k: 1.9, value: 10.6, cap: 3 },
  // Bought from their own tenth of the pool, and paid for again out of its regular damage (TRADE) — Max, 2026-10-23.
  legendary: { base: 250, k: 2.0, value: 4.0, cap: 3, perHero: true, legendary: true },
  lres: { base: 80, k: 2.0, value: 2.0, cap: 3, legendary: true },
  lair: { base: 80, k: 2.0, value: 5.0, cap: 2, legendary: true },
};
/** The pool's three purses (Max, 2026-10-23: "knock 5% off each and add a final 10% for lair and legendary actions"):
 * its numbers 35%, legendary and lair 10%, its other features the rest — so a feature coming into reach never takes
 * points out of its HP or damage. What one purse can't spend goes on to the next. */
export const SHARES = { stat: 0.35, legendary: 0.1 };

/** The nth unit of a brick, at this pool and party size. */
export const brickCost = (b: Brick, n: number, pool: number, size = 4) =>
  Math.ceil(BRICKS[b].base * (BRICKS[b].stat ? pool / 1200 : 1) * (BRICKS[b].perHero ? 4 / Math.max(1, size) : 1) * n ** BRICKS[b].k);

/** Buys the best value per point until nothing more fits: stats first from their purse (priced in the party's units,
 * so scaled with the pool), features from theirs. */
export function buy(pool: number, size = 4, lair = true): Record<Brick, number> {
  const got = Object.fromEntries(Object.keys(BRICKS).map(b => [b, 0])) as Record<Brick, number>;
  const cost = (b: Brick, n: number) => brickCost(b, n, pool, size);
  const shop = (names: Brick[], left: number) => {
    for (;;) {
      const fits = names.filter(b => got[b] < (BRICKS[b].cap ?? Infinity) && cost(b, got[b] + 1) <= left);
      if (!fits.length) return left;
      const b = fits.reduce((x, y) => (BRICKS[y].value / cost(y, got[y] + 1) > BRICKS[x].value / cost(x, got[x] + 1) ? y : x));
      left -= cost(b, ++got[b]);
    }
  };
  // No room of its own to act (a test arena): no lair to buy.
  const all = (Object.keys(BRICKS) as Brick[]).filter(b => lair || b !== 'lair');
  // Legendary and lair first, from their own share; what it can't spend joins the features', whose leftovers join the stats'.
  const spare = shop(all.filter(b => BRICKS[b].legendary), pool * SHARES.legendary);
  const left = shop(all.filter(b => !BRICKS[b].stat && !BRICKS[b].legendary), pool * (1 - SHARES.stat - SHARES.legendary) + spare);
  shop(all.filter(b => BRICKS[b].stat), pool * SHARES.stat + left);
  return got;
}

/** Its whole round of attacks, at most this many of one hero's HP: they can all land on the same one, so a big party's
 * boss can't put a big party's worth of damage into one hero a turn. ponytail: a big party is under-threatened as a
 * result (six heroes: 55-80% of their HP over the fight, 2026-10-23) — legendary actions are the answer, phase 2. */
const ROUND_CAP = 0.9;
/** How much more of a lone hero's HP their boss deals a round. Tuning knob. */
export const SOLO = 1.5;
/** What each lair action and legendary point takes off its regular damage — they're extra turns of damage, so a boss
 * that buys them hits a little softer the rest of the time. 10% of the pool alone barely moved its threat (the rising
 * cost curve: the last points bought are the dearest), so they pay out of its strength too. Calibrated 2026-10-23:
 * 2019/2100 on the 15-question checklist (every party size 1-6 and the modelled four). Tuning knobs. */
export const TRADE = { lair: 0.25, legendary: 0.1 };

/** What was bought, as numbers against this party. Its round is split into attacks no bigger than 40% of a hero's HP;
 * an action or set piece hits one hero for at most 45% of theirs — a big move, never a one-shot. */
export function toNumbers(got: Record<Brick, number>, p: PartyMeasure) {
  // Its lair and legendary points come out of its regular damage: each lair action 10% of it, each point 5%.
  const traded = 1 - TRADE.lair * got.lair - TRADE.legendary * got.legendary;
  // Against a lone hero its round counts for more of their HP: its areas catch one, not two, and its legendary points
  // come four times dear (perHero) — solo bosses dealt 45-79% against the 80-130% asked; two and three heroes were in
  // band already (calibrate, 2026-10-29).
  const round = Math.min(p.hp * (0.10 + 0.025 * got.dmg) * (p.size <= 1 ? SOLO : 1), ROUND_CAP * p.heroHp) * traded;
  return {
    hp: Math.round(p.dpr * (1.2 + 0.12 * got.hp)),
    ac: Math.round(p.hit + 7 + got.ac),
    hit: Math.round(p.ac - 11 + got.hit),
    dc: Math.round(p.save + 9 + got.hit),
    round,
    attacks: Math.max(1, Math.min(4, Math.ceil(round / (0.4 * p.heroHp)))),
    actionDamage: Math.min(round * 0.75, 0.45 * p.heroHp),
    setPieceDamage: Math.min(round * 1.25, 0.45 * p.heroHp),
    resistances: got.resist, actions: got.action, setPieces: got.setpiece, setbacks: got.setback,
    legendary: got.legendary, legendaryResistance: got.lres, lairActions: got.lair,
    // Its room lands at once, every round, untelegraphed — a nudge, not a second set piece (as D&D's lair actions are
    // mostly control): a tenth of a hero's HP.
    lairDamage: Math.min(round * 0.3, 0.1 * p.heroHp),
    wards: p.wards ?? {},
  };
}
export type BossNumbers = ReturnType<typeof toNumbers>;

/** The whole purchase for a party: their pool plus what its weakness gives back against them. */
export function budgetFor(chars: Character[], weakness?: BossWeakness, lair = true): { build: BossBuild; numbers: BossNumbers } {
  const party = measureParty(chars);
  const base = poolFor(chars.map(c => c.level ?? 1));
  const refund = refundFor(weakness, chars, base);
  const pool = base + refund;
  const bought = buy(pool, party.size, lair);
  return { build: { pool, refund, bought, party }, numbers: toNumbers(bought, party) };
}

// ── Its weakness, and fair resistances ────────────────────────────────────────────────────────────────────────────

/** A damage type that makes up this much of the party's damage is theirs: the boss never resists it. */
const THEIR_TYPE = 0.4;
/** The types it may not resist or be immune to — resisting the party's own damage isn't a fight, it's a wall. */
export const theirDamage = (p: PartyMeasure): string[] => Object.entries(p.damageTypes).filter(([, share]) => share >= THEIR_TYPE).map(([t]) => t);

/** The conditions someone in the party can lay on it: any from a spell they know, and Prone, which anyone can (a Shove). */
function inflicts(chars: Character[]): Set<string> {
  const out = new Set(['Prone']);
  for (const c of chars) for (const name of c.spells ?? []) {
    const combat = findSpell(name)?.combat;
    if (!combat) continue;
    for (const e of Object.values(combat).flatMap(v => (Array.isArray(v) ? v : []))) if (e?.type === 'condition' && e.condition) out.add(e.condition);
  }
  return out;
}

/**
 * The points its weakness gives back, priced against the party that will exploit it — worth nothing if they can't:
 *  - double damage from a type: what that does to its HP against them (their share of that type, half its stat purse);
 *  - a condition it barely resists: a fixed share, only if one of them can lay it;
 *  - a part that breaks easily: a fixed share. ponytail: flat — its worth turns on what the part holds, which isn't
 *    built yet; price by the part's held attack once holds come before the budget.
 * Never more than a quarter of the pool.
 */
export function refundFor(weakness: BossWeakness | undefined, chars: Character[], pool: number): number {
  if (!weakness) return 0;
  const party = measureParty(chars);
  const share = weakness.kind === 'vulnerability' ? (party.damageTypes[weakness.damageType] ?? 0) * SHARES.stat * 0.5
    : weakness.kind === 'condition' ? (inflicts(chars).has(weakness.condition) ? 0.08 : 0)
    : 0.06;
  return Math.round(pool * Math.min(0.25, share));
}

// ── The fight it should make (the checklist's model) ───────────────────────────────────────────────────────────────

export const hitOn = (bonus: number, ac: number) => Math.max(0.05, Math.min(0.95, (21 - (ac - bonus)) / 20));

/** How the fight should go on average: rounds it lasts, the share of the party's HP it deals, its average turn on one
 * hero. Averages only — the calibration's model, not a simulation. */
export function expectFight(b: BossNumbers, p: PartyMeasure) {
  const pHit = hitOn(p.hit, b.ac);
  // A setback's temp HP and healing; a legendary resistance shrugging off a control spell; legendary moves stepping out
  // of the press — each a share of its HP, a move worth more the more heroes there are to crowd it.
  const ehp = b.hp * (1 + 0.1 * b.setbacks + 0.04 * b.legendaryResistance + 0.03 * b.legendary * (p.size / 4));
  const rounds = ehp / (p.dpr * pHit * (1 - 0.1 * b.resistances));
  const bHit = hitOn(b.hit, p.ac);
  const fail = Math.max(0.05, Math.min(0.95, (b.dc - p.save - 1) / 20));
  const saveAvg = fail + (1 - fail) / 2;
  // Its action takes its attacks' place on up to half its turns; set pieces cycle, one landing about every 2 rounds. An
  // area catches about 2 heroes (a set piece, telegraphed, 1.5) — never more than there are.
  const f = Math.min(0.5, b.actions / 3);
  const late = 1 + 0.1 * b.setbacks; // a setback and its moveset, over the second half
  // Legendary points: a strike once between its turns, a second point most often a cast off recharge (a third a move).
  const legendary = (b.legendary ? (b.round / b.attacks) * bHit : 0) + (b.legendary >= 2 ? 0.3 * b.actionDamage * saveAvg : 0);
  // Its room, every round, on about two heroes.
  const lair = b.lairActions ? b.lairDamage * Math.min(2, p.size) * saveAvg * (1 + 0.1 * (b.lairActions - 1)) : 0;
  const dpr = (b.round * bHit * (1 - f) + f * b.actionDamage * Math.min(2, p.size) * saveAvg
    + (b.setPieces ? (b.setPieceDamage * Math.min(1.5, p.size) * saveAvg * 0.5) / 2 * (1 + 0.1 * (b.setPieces - 1)) : 0) + legendary + lair) * late;
  // Focusing one hero: its attacks, a set piece landing on them, and a legendary strike after their turn.
  const focus = b.round * bHit + (b.setPieces ? b.setPieceDamage * saveAvg : 0) + (b.legendary ? (b.round / b.attacks) * bHit : 0);
  return { rounds, share: (dpr * rounds) / p.hp, pHit, bHit, fail, focus, dpr };
}

/** What buying `got` cost, brick by brick, at `pool`. */
export function spentOn(got: Record<Brick, number>, pool: number, size = 4): Record<Brick, number> {
  return Object.fromEntries((Object.keys(got) as Brick[]).map(b => [b, Array.from({ length: got[b] }, (_, i) => brickCost(b, i + 1, pool, size)).reduce((t, c) => t + c, 0)])) as Record<Brick, number>;
}

/**
 * The 15 questions a bought boss is judged on (calibration: this file's selfcheck, experiments/boss-build): the fight's
 * length, its threat, no expected one-shot, fair hit and save chances both ways, a rounded build, against the boss one
 * level down (`prev`) never weaker and never fewer features — and what legendary and lair actions are for: enough turns
 * against a big party, an answer to control, variety, its room in play, no more legendary points than heroes to spend
 * them between. Each is [question, passed].
 */
export function checklist(level: number, pool: number, got: Record<Brick, number>, b: BossNumbers, p: PartyMeasure, prev?: { numbers: BossNumbers; got: Record<Brick, number> }): [string, boolean][] {
  const f = expectFight(b, p);
  const spent = Object.values(spentOn(got, pool, p.size));
  const used = spent.reduce((t, c) => t + c, 0);
  const feats = (g: Record<Brick, number>) => g.action + g.setpiece + g.setback + g.legendary + g.lres + g.lair;
  return [
    ['lasts 4-6 rounds', f.rounds >= 4 && f.rounds <= 6],
    ['deals 80-130% of party HP', f.share >= 0.8 && f.share <= 1.3],
    ['its average turn on one hero < 90% of their HP', f.focus < 0.9 * p.heroHp],
    ['party hits it 45-75%', f.pHit >= 0.45 && f.pHit <= 0.75],
    ['it hits the party 45-75%', f.bHit >= 0.45 && f.bHit <= 0.75],
    ['its saves failed 35-65%', f.fail >= 0.35 && f.fail <= 0.65],
    ['no brick > 40% of points', Math.max(...spent) <= 0.4 * used],
    ['HP and round damage never drop', !prev || (b.hp >= prev.numbers.hp && b.round >= prev.numbers.round)],
    ['features never drop; set piece + setback by L3', (!prev || feats(got) >= feats(prev.got)) && (level < 3 || (got.setpiece > 0 && got.setback > 0))],
    ['pool used >= 95%', used >= 0.95 * pool],
    // What legendary and lair actions are for — action economy, control, variety — which a damage-and-time list can't see.
    ['acts once per two hero turns (3+ heroes)', p.size < 3 || 1 + got.legendary + (got.lair ? 1 : 0) >= Math.ceil(p.size / 2)],
    ['shrugs off control from L5 (legendary resistance)', level < 5 || got.lres > 0],
    ['3+ kinds of feature by L5', level < 5 || [got.action, got.setpiece, got.setback, got.legendary, got.lair].filter(n => n > 0).length >= 3],
    ['its room acts from L5 (lair action)', level < 5 || got.lair > 0],
    ['legendary points at most heroes - 1', got.legendary <= Math.max(0, p.size - 1)],
  ];
}
