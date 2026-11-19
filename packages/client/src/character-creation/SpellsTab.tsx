import { useEffect, useState } from 'react';
import { CLASS_FEATURES, PACT_OF_THE_TOME, offSheetSpells, spellEnabled } from "shared";
import { useAppMeta } from '../AppMetaContext.tsx';
import type { Spell } from 'shared';
import { useCharacter } from './CharacterContext.tsx';
import HelpBlock, { HelpText } from './HelpBlock.tsx';
import { CLASS_SPELL_ADVICE, LINEAGE_SPELL_ADVICE, MAGIC_INITIATE_ADVICE } from './classLore.ts';
import SpellBrowser from './SpellBrowser.tsx';
import { CLASS_SPELL_ALLOWANCE, FEAT_SPELL_GRANTS, BACKGROUND_FEAT, speciesSpellGrant } from './srd.ts';

const API = `http://${window.location.hostname}:3001`;



type SpellSourceInputs = Pick<ReturnType<typeof useCharacter>, 'characterClass' | 'background' | 'species' | 'subspecies' | 'speciesOriginFeat' | 'invocations' | 'learnedSpells'>;

/** learnedSpells minus every pick whose source the character no longer has — an old class, a
 * background's or Versatile's old Magic Initiate, a lineage, an invocation. Call it with the new
 * choice applied whenever any of those changes (same pattern as SkillPicker's pruneSkills). */
export function pruneSpells(c: SpellSourceInputs): Record<string, string> {
  const valid = new Set<string | undefined>([
    c.characterClass,
    c.background ? BACKGROUND_FEAT[c.background] : undefined,
    c.species === 'Human' ? c.speciesOriginFeat : undefined,
    speciesSpellGrant(c.species, c.subspecies)?.label,
    ...c.invocations,
  ]);
  return Object.fromEntries(Object.entries(c.learnedSpells).filter(([, src]) => valid.has(src)));
}

export default function SpellsTab() {
  const c = useCharacter();
  const { enabledSources } = useAppMeta();

  const isSpellcaster = c.characterClass
    ? (CLASS_FEATURES[c.characterClass] ?? []).some(f => f.name === 'Spellcasting' || f.name === 'Pact Magic')
    : false;

  const allowance = CLASS_SPELL_ALLOWANCE[c.characterClass] ?? null;

  // Every character's Background grants a fixed Origin feat; a Human additionally gets one of
  // their own choice (Versatile). Either or both can be a Magic Initiate variant, and each is
  // tracked as an independent pool (own cantrip/spell cap, own label) so they never merge.
  const bgFeatName = c.background ? BACKGROUND_FEAT[c.background] : undefined;
  const featSourceNames = [...new Set([bgFeatName, c.species === 'Human' ? c.speciesOriginFeat : undefined])]
    .filter((name): name is string => !!name && name in FEAT_SPELL_GRANTS);
  const featSources = featSourceNames.map(name => ({ name, grant: FEAT_SPELL_GRANTS[name]! }));

  // Species/lineage cantrips (High Elf, Tiefling, ...) — a third independent pool, labelled by
  // lineage. Fixed-spell lineages only accept their own defaults; High Elf takes any Wizard cantrip.
  const lineage = speciesSpellGrant(c.species, c.subspecies);
  function lineageEligible(spell: Spell): boolean {
    if (!lineage || spell.level !== 0) return false;
    return lineage.forClass ? spell.classes.includes(lineage.forClass) : lineage.cantrips.includes(spell.name);
  }

  // Pact of the Tome — a fourth pool: any class's cantrips, and level 1 spells with the Ritual tag.
  const tome = c.invocations.includes(PACT_OF_THE_TOME.label);
  function tomeEligible(spell: Spell): boolean {
    return tome && (spell.level === 0 || (spell.level === 1 && spell.isRitual));
  }

  // A spell only reachable through a feat's class or a lineage (not also on the character's own
  // class list) can never draw from the class pool. Used for the "foreign spell" badge in the
  // browser; the actual pool a *learned* spell drew from is its recorded source.
  function featOnlySource(spell: Spell): string | undefined {
    if (spell.classes.includes(c.characterClass)) return undefined;
    return featSources.find(fs => spell.classes.includes(fs.grant.forClass))?.name ?? (lineageEligible(spell) ? lineage!.label : undefined)
      ?? (tomeEligible(spell) ? PACT_OF_THE_TOME.label : undefined);
  }

  // Thaumaturge (Divine Order) and Magician (Primal Order) each know one cantrip beyond the
  // class's normal allowance — see ClassFeaturesTab/effectiveWeaponProfs' sibling note in shared.
  const orderCantripBonus =
    (c.characterClass === 'Cleric' && c.classOrder === 'Thaumaturge') ||
    (c.characterClass === 'Druid' && c.classOrder === 'Magician') ? 1 : 0;
  const maxCantrips = (allowance?.cantrips ?? 0) + orderCantripBonus;
  const maxSpells   = allowance?.spells  ?? 0;

  const [allSpells, setAllSpells] = useState<Spell[]>([]);
  const [loading, setLoading]    = useState(false);

  // Character creation is always level 1 — only cantrips and 1st-level spells are learnable. A
  // lineage's fixed cantrips can sit on any class list, so fetch by level and keep whatever some
  // pool (class, feat, lineage) could learn.
  useEffect(() => {
    if (!c.characterClass && featSources.length === 0 && !lineage) return;
    setLoading(true);
    fetch(`${API}/api/spells?level=0&level=1`)
      .then(r => r.json())
      // Favored Enemy's Hunter's Mark is always prepared through the feature — never one of the picks.
      .then((data: Spell[]) => setAllSpells(data.filter(s => spellEnabled(s, enabledSources) && !offSheetSpells({ class: c.characterClass, level: 1 }).includes(s.name) && (
        s.classes.includes(c.characterClass) || featSources.some(fs => s.classes.includes(fs.grant.forClass)) || lineageEligible(s) || tomeEligible(s)))))
      .catch(() => setAllSpells([]))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.characterClass, featSourceNames.join(','), lineage?.label, tome, enabledSources]);


  const learnedSet = new Set(Object.keys(c.learnedSpells));

  function countBySource(level0: boolean, source: string): number {
    return Object.entries(c.learnedSpells).filter(([name, src]) => {
      if (src !== source) return false;
      const s = allSpells.find(sp => sp.name === name && (level0 ? sp.level === 0 : sp.level > 0));
      return !!s;
    }).length;
  }
  const learnedCantrips     = countBySource(true, c.characterClass);
  const learnedSpellCount   = countBySource(false, c.characterClass);
  const learnedLineageCantrips = lineage ? countBySource(true, lineage.label) : 0;
  const learnedTomeCantrips = countBySource(true, PACT_OF_THE_TOME.label);
  const learnedTomeSpells   = countBySource(false, PACT_OF_THE_TOME.label);

  // A same-class Magic Initiate merges its spell list with the class's own, so most spells are
  // eligible for either pool. Class slots fill first; once those are full, eligible spells spill
  // into a feat's own slots instead of being blocked outright.
  function classSlot(spell: Spell): boolean {
    const isCantrip = spell.level === 0;
    return spell.classes.includes(c.characterClass) &&
      (isCantrip ? learnedCantrips < maxCantrips : learnedSpellCount < maxSpells);
  }
  function featSlotSource(spell: Spell): string | undefined {
    const isCantrip = spell.level === 0;
    return featSources.find(fs => {
      if (!spell.classes.includes(fs.grant.forClass)) return false;
      const learned = countBySource(isCantrip, fs.name);
      return isCantrip ? learned < fs.grant.cantrips : learned < fs.grant.spells;
    })?.name;
  }

  function lineageSlot(spell: Spell): string | undefined {
    return lineage && lineageEligible(spell) && learnedLineageCantrips < lineage.cantrips.length ? lineage.label : undefined;
  }

  function tomeSlot(spell: Spell): string | undefined {
    if (!tomeEligible(spell)) return undefined;
    const open = spell.level === 0 ? learnedTomeCantrips < PACT_OF_THE_TOME.cantrips : learnedTomeSpells < PACT_OF_THE_TOME.spells;
    return open ? PACT_OF_THE_TOME.label : undefined;
  }

  function limitReached(spell: Spell): boolean {
    return !classSlot(spell) && !featSlotSource(spell) && !lineageSlot(spell) && !tomeSlot(spell);
  }

  function toggleLearn(spell: Spell) {
    if (learnedSet.has(spell.name)) {
      const next = { ...c.learnedSpells };
      delete next[spell.name];
      c.set('learnedSpells', next);
    } else {
      const source = classSlot(spell) ? c.characterClass : featSlotSource(spell) ?? lineageSlot(spell) ?? tomeSlot(spell);
      if (!source) return;
      c.set('learnedSpells', { ...c.learnedSpells, [spell.name]: source });
    }
  }

  if (!isSpellcaster && featSources.length === 0 && !lineage) {
    return (
      <div className="spells-placeholder">
        <p className="spells-placeholder-title">No Spellcasting</p>
        <p className="spells-placeholder-body">
          {c.characterClass
            ? `${c.characterClass}s do not have the ability to cast spells.`
            : 'Select a class to see spellcasting information.'}
        </p>
      </div>
    );
  }

  // One helper block: the class's own advice wins; Magic Initiate (feat) only speaks for a class that doesn't cast.
  const advice = isSpellcaster ? CLASS_SPELL_ADVICE[c.characterClass]
    : featSources.length > 0 ? MAGIC_INITIATE_ADVICE : LINEAGE_SPELL_ADVICE;
  const adviceTitle = isSpellcaster ? `Choosing Spells as a ${c.characterClass}` : featSources.length > 0 ? 'Choosing Spells with Magic Initiate' : 'Choosing Cantrips';

  return (
    <div className="spells-tab">
      {advice && <HelpBlock title={adviceTitle}><HelpText lines={advice} /></HelpBlock>}

      <SpellBrowser
        title="Spells"
        spells={allSpells}
        picked={[...learnedSet]}
        onToggle={toggleLearn}
        isDimmed={limitReached}
        loading={loading}
        sourceTag={spell => { const source = c.learnedSpells[spell.name] ?? featOnlySource(spell); return source !== c.characterClass ? source : undefined; }}
        counts={<>
              {maxCantrips > 0 && <span className={learnedCantrips >= maxCantrips ? 'spells-count spells-count--full' : 'spells-count'}>{learnedCantrips}/{maxCantrips} cantrips</span>}
              {maxSpells > 0   && <span className={learnedSpellCount >= maxSpells ? 'spells-count spells-count--full' : 'spells-count'}>{learnedSpellCount}/{maxSpells} spells</span>}
              {featSources.flatMap(fs => {
                const learnedFeatCantrips = countBySource(true, fs.name);
                const learnedFeatSpells   = countBySource(false, fs.name);
                return [
                  fs.grant.cantrips > 0 && <span key={`${fs.name}-c`} className={learnedFeatCantrips >= fs.grant.cantrips ? 'spells-count spells-count--full' : 'spells-count'}>{learnedFeatCantrips}/{fs.grant.cantrips} {fs.name} cantrips</span>,
                  fs.grant.spells > 0   && <span key={`${fs.name}-s`} className={learnedFeatSpells >= fs.grant.spells ? 'spells-count spells-count--full' : 'spells-count'}>{learnedFeatSpells}/{fs.grant.spells} {fs.name} spells</span>,
                ];
              })}
              {tome && <span className={learnedTomeCantrips >= PACT_OF_THE_TOME.cantrips ? 'spells-count spells-count--full' : 'spells-count'}>{learnedTomeCantrips}/{PACT_OF_THE_TOME.cantrips} {PACT_OF_THE_TOME.label} cantrips</span>}
              {tome && <span className={learnedTomeSpells >= PACT_OF_THE_TOME.spells ? 'spells-count spells-count--full' : 'spells-count'}>{learnedTomeSpells}/{PACT_OF_THE_TOME.spells} {PACT_OF_THE_TOME.label} rituals</span>}
              {lineage && <span className={learnedLineageCantrips >= lineage.cantrips.length ? 'spells-count spells-count--full' : 'spells-count'}>{learnedLineageCantrips}/{lineage.cantrips.length} {lineage.label} cantrips</span>}
        </>}
      />
    </div>
  );
}
