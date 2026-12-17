import { useCallback, useEffect, useMemo, useState } from 'react';
import { priceGmUnit, unitAttacks as attacksOf, weightsOf, type BossAiPart, type BossParty, type EnemyStatBlock, type GmBossDraft, type GmBossEntry, type GmDifficulty, type GmEncounter, type GmEncounterEntry, type GmEncounterPrice, type GmPartyMeasure, type GmUnit, type GmUnitRole, type GmUpload } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import { gmFetch, gmPost } from './gmFetch.ts';
import { useHeld } from './useHeld.ts';

export interface PartyGroupOption { track: string; members: string[] }
type Priced = { price: GmEncounterPrice; bosses: Record<string, EnemyStatBlock> };

const fresh = (): GmEncounter => ({ id: '', name: '', difficulty: 'moderate', party: { kind: 'all' }, units: [] });
export const NO_UPGRADES: GmUnit['upgrades'] = { hp: 0, ac: 0, hit: 0, dmg: 0, actions: 0 };
/** The creature with its attacks the engine's to set again, its old ones' budget weights forgotten: for new attacks. */
const refitted = ({ written: _written, attackWeights: _weights, ...u }: GmUnit): GmUnit => u;

/**
 * The encounter designer's state (docs/CO-GM.md, Encounter Design): the game's saved encounters, the one open, its last
 * Price, and the unit open in the right column. The unit is a draft, priced live against its own purse in the browser
 * (shared priceGmUnit) on every edit; only Save Creature puts it in the encounter — and reprices the whole.
 */
export function useEncounterDesign(campaignId: string, platform: Platform) {
  const [entries, setEntries] = useState<GmEncounterEntry[]>([]);
  const [bosses, setBosses] = useState<GmBossEntry[]>([]);
  const [groups, setGroups] = useState<PartyGroupOption[]>([]);
  // Held on this device (useHeld): the encounter open, edits and all, back after a tab switch or a reload.
  const [encounter, setEncounter] = useHeld<GmEncounter>(campaignId, 'encounter:open', fresh());
  const [price, setPrice] = useState<GmEncounterPrice | null>(null);
  const [unit, setUnit] = useState<GmUnit | null>(null);
  /** Who it's priced against, measured once per party pick: the open creature's live price reads it. */
  const [measure, setMeasure] = useState<GmPartyMeasure | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => gmFetch<GmEncounterEntry[]>(campaignId, 'encounters', platform).then(setEntries, () => {}), [campaignId, platform]);
  useEffect(() => {
    void refresh();
    void gmFetch<PartyGroupOption[]>(campaignId, 'bosses/parties', platform).then(setGroups, () => {});
    void gmFetch<GmBossEntry[]>(campaignId, 'bosses', platform).then(setBosses, () => {});
  }, [campaignId, platform, refresh]);
  const track = encounter.party.kind === 'group' ? encounter.party.track : '';
  useEffect(() => {
    setMeasure(null);
    void gmFetch<GmPartyMeasure>(campaignId, `encounters/party${track ? `?track=${encodeURIComponent(track)}` : ''}`, platform)
      .then(setMeasure, (err: Error) => setError(err.message));
  }, [campaignId, platform, track]);
  // The open creature against its own purse, as it is right now: pure math on the party measured above, no request.
  const unitPrice = useMemo(() => (unit && measure ? priceGmUnit(unit, measure, encounter.difficulty) : null), [unit, measure, encounter.difficulty]);

  /** Its attacks as the fight would roll them against that party; null until it's measured. */
  const unitAttacks = useMemo(() => (unit && (measure || unit.written) ? (unit.written ? { attacks: unit.base.attacks, multiattack: unit.base.multiattack ?? 1 } : attacksOf(unit, measure!, encounter.difficulty)) : null), [unit, measure, encounter.difficulty]);

  /** Runs one request, showing what it's doing and why it failed. */
  const run = async (what: string, job: () => Promise<void>) => {
    setBusy(what); setError(null);
    try { await job(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(null); }
  };
  const priced = (enc: GmEncounter) => gmPost<Priced>(campaignId, 'encounters/price', { encounter: enc }, platform);
  /** The encounter's own fields: its Price no longer holds. */
  const change = (patch: Partial<GmEncounter>) => { setEncounter(e => ({ ...e, ...patch })); setPrice(null); };
  const edit = (change: (u: GmUnit) => GmUnit) => setUnit(u => (u ? change(u) : u));
  const open = (enc: GmEncounter) => { setEncounter(enc); setPrice(null); setUnit(null); setError(null); };

  return {
    entries, groups, bosses, encounter, price, unit, unitPrice, unitAttacks, busy, error,
    newEncounter: () => open(fresh()),
    load: (id: string) => run('open', async () => open(await gmFetch<GmEncounter>(campaignId, `encounters/${id}`, platform))),
    setName: (name: string) => setEncounter(e => ({ ...e, name })),
    setDifficulty: (difficulty: GmDifficulty) => change({ difficulty }),
    setParty: (party: BossParty) => change({ party }),
    /** The fight's purse against the party as it stands, and what its saved creatures spend of it. */
    calculate: () => run('price', async () => setPrice((await priced(encounter)).price)),
    save: () => run('save', async () => {
      const { id } = await gmPost<{ id: string }>(campaignId, 'encounters', { encounter }, platform);
      setEncounter(e => ({ ...e, id }));
      await refresh();
    }),
    remove: () => run('delete', async () => {
      if (encounter.id) await gmPost(campaignId, `encounters/${encounter.id}`, {}, platform, 'DELETE');
      open(fresh());
      await refresh();
    }),
    /** A blank creature — a plain Infantry to start from — put in the list and opened. */
    addUnit: () => run('add', async () => {
      const { base } = await gmFetch<{ base: EnemyStatBlock }>(campaignId, 'unit-types/Infantry', platform);
      const added: GmUnit = { id: crypto.randomUUID(), count: 1, rank: 'regular', role: 'Infantry', base: { ...base, name: 'New monster' }, upgrades: { ...NO_UPGRADES } };
      setEncounter(e => ({ ...e, units: [...e.units, added] }));
      setPrice(null); setUnit(added);
    }),
    select: (id: string) => setUnit(encounter.units.find(u => u.id === id) ?? null),
    /** Changes the open creature's draft only. */
    editUnit: edit,
    /** How many of a creature the encounter has: the list's, so saving the creature open never changes it. */
    setCount: (id: string, count: number) => change({ units: encounter.units.map(u => (u.id === id ? { ...u, count } : u)) }),
    /** A name is only a name: its numbers stay fitted if they were. */
    renameAttack: (i: number, name: string) => edit(u => ({ ...u, base: { ...u.base, attacks: u.base.attacks.map((a, j) => (j === i ? { ...a, name } : a)) } })),
    /** The GM's own attacks from here on, its budget held at what it was when first written. */
    writeAttacks: (attacks: EnemyStatBlock['attacks'], multiattack: number) => edit(u => {
      const { hit, dmg } = weightsOf(u.base);
      return { ...u, written: true, attackWeights: u.attackWeights ?? { hit, dmg }, base: { ...u.base, attacks, multiattack } };
    }),
    /** Back to numbers the engine sets from its budget, for whatever party it meets. */
    fitAttacks: () => edit(({ written: _written, ...u }) => u),
    /** A pre-made monster's block, rank and type in place of the draft's — still the same creature in the list. */
    pickMonster: (key: string) => run('monster', async () => {
      const m = await gmFetch<Omit<GmUnit, 'id' | 'count' | 'upgrades'>>(campaignId, `monsters/${key}`, platform);
      edit(u => ({ ...refitted(u), ...m, boss: u.boss }));
    }),
    /** A unit type's moves and stats in place of the draft's, its name, look and picture kept. A boss may be several
     * types at once: the first sets its stats, every one adds its attacks and actions. */
    applyTypes: (roles: GmUnitRole[]) => run('type', async () => {
      if (!roles.length) return;
      const blocks = await Promise.all(roles.map(r => gmFetch<{ base: EnemyStatBlock }>(campaignId, `unit-types/${r}`, platform).then(x => x.base)));
      const first = blocks[0]!;
      edit(u => ({
        ...refitted(u), role: roles[0]!,
        base: {
          ...u.base, stats: first.stats, speed: first.speed, tactics: first.tactics, multiattack: first.multiattack,
          attacks: blocks.flatMap(b => b.attacks),
          actions: blocks.flatMap((b, i) => (b.actions ?? []).map(a => ({ ...a, id: `${a.id}-${roles[i]!.toLowerCase()}` }))),
        },
      }));
    }),
    /** A boss from the game's boss library as this creature: its block, what it bought, its weakness. */
    loadBoss: (id: string) => run('boss', async () => {
      const draft = await gmFetch<GmBossDraft>(campaignId, `bosses/${id}`, platform);
      edit(u => ({ ...refitted(u), ...(draft.written ? { written: true as const } : {}), base: { ...draft.boss, id: u.base.id }, boss: { bought: draft.bought, ...(draft.weakness ? { weakness: draft.weakness } : {}) } }));
    }),
    /** The AI writes a whole fight from the GM's idea, bought for the party at its difficulty — its creatures replace the
     * encounter's (api coGm/encounterAi.ts). Priced at once, as Calculate Budget would. */
    generateEncounter: (idea: string) => run('ai:encounter', async () => {
      const { encounter: made } = await gmPost<{ encounter: GmEncounter }>(campaignId, 'encounters/ai', { encounter, idea }, platform);
      setEncounter(made); setUnit(null);
      setPrice((await priced({ ...made, name: made.name.trim() || 'Untitled' })).price);
    }),
    /** The AI writes the open creature again, whole: an ordinary one bought up to its purse, a boss every part in a row. */
    generateUnit: (idea: string) => run('ai:unit', async () => {
      if (!unit) return;
      const { unit: made } = await gmPost<{ unit: GmUnit }>(campaignId, 'encounters/ai/unit', { encounter, unit, idea }, platform);
      setUnit(made);
    }),
    /** The AI writes one part of a boss (api coGm/bossAi.ts), priced against the encounter's party. */
    bossAi: (part: BossAiPart, extra: { idea?: string; index?: number } = {}) => run(`ai:${part}`, async () => {
      if (!unit?.boss) return;
      const draft: GmBossDraft = { ...unit.boss, boss: { ...unit.base, isBoss: true }, party: encounter.party, ...(unit.written ? { written: true } : {}) };
      const { boss } = await gmPost<{ boss: EnemyStatBlock }>(campaignId, 'bosses/ai', { draft, part, ...extra }, platform);
      edit(u => ({ ...(part === 'stats' ? refitted(u) : u), base: boss, ...(u.boss && boss.weakness ? { boss: { ...u.boss, weakness: boss.weakness } } : {}) }));
    }),
    /** Its token picture: an image of the GM's (cropped, base64 JPEG), kept with the game's uploads… */
    uploadPicture: (base64image: string) => run('picture', async () => {
      const made = await gmPost<GmUpload>(campaignId, 'uploads', { base64image }, platform);
      edit(u => ({ ...u, base: { ...u.base, portraitSrc: made.url } }));
    }),
    /** …or one the AI draws from its name and look. */
    drawPicture: () => run('picture', async () => {
      if (!unit) return;
      const { url } = await gmPost<{ url: string }>(campaignId, 'encounters/portrait', { name: unit.base.name, appearance: unit.base.appearance ?? '', isBoss: !!unit.boss }, platform);
      edit(u => ({ ...u, base: { ...u.base, portraitSrc: url } }));
    }),
    /** Puts the draft in the encounter and reprices both. */
    saveUnit: () => run('save-unit', async () => {
      if (!unit) return;
      const saved = (count: number) => ({ ...unit, count: unit.boss ? 1 : count });
      const next = { ...encounter, units: encounter.units.some(u => u.id === unit.id) ? encounter.units.map(u => (u.id === unit.id ? saved(u.count) : u)) : [...encounter.units, saved(unit.count)] };
      setEncounter(next);
      setPrice((await priced(next)).price);
    }),
    removeUnit: (id: string) => {
      change({ units: encounter.units.filter(u => u.id !== id) });
      if (unit?.id === id) setUnit(null);
    },
  };
}

export type EncounterDesignState = ReturnType<typeof useEncounterDesign>;
