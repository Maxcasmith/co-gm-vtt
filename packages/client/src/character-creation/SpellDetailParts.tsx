import { useMemo, useState } from 'react';
import { actionCostFromCastingTime, type Spell } from 'shared';
import { Tooltip } from '../components/Tooltip/Tooltip.tsx';
import { DamageTypeIcon } from '../characterSheet/DamageTypeIcon.tsx';
import { baseLevel, spellDamageLines, spellDamageTiers } from './spellDamage.ts';
import { AVG_TIP, RANGE_PILL_TIP, RITUAL_TIP, VALUE_TIPS, VALUE_TITLES, castTimeTip, componentsTip, durationTip, levelTip, rangeTip, schoolTip } from './spellGlossary.ts';

// Spell detail building blocks shared by the character creator's Spell Details and the character sheet's spell panel.
// Styles: character-sheet-panel.css (.spells-detail-*, .spells-dmg-*).

/** Casting-time kind for the colour key: anything that isn't an action, bonus action or reaction (1 Min., 1 Hour…) is "timed". */
export const castKind = (spell: Spell): string => actionCostFromCastingTime(spell.castingTime) ?? 'timed';

/** "Cantrip · Evocation · Ritual", each with its beginner tooltip. */
export function SpellLevelLine({ spell }: { spell: Spell }) {
  return (
    <span className="spells-detail-level">
      <Tooltip text={levelTip(spell)} className="spells-tip">{spell.levelLabel}</Tooltip>
      {' · '}<Tooltip text={schoolTip(spell.school)} className="spells-tip">{spell.school}</Tooltip>
      {spell.isRitual && <>{' · '}<Tooltip text={RITUAL_TIP} className="spells-tip">Ritual</Tooltip></>}
    </span>
  );
}

/** Casting Time, Range, Components and Duration as a 2×2 of cells, each explaining itself on hover. */
export function SpellStats({ spell }: { spell: Spell }) {
  return (
    <dl className="spells-detail-stats">
      <Tooltip as="div" text={castTimeTip(spell.castingTime)}><dt>Casting Time</dt><dd><span className={`cast-pip cast-pip--${castKind(spell)}`} />{spell.castingTime}</dd></Tooltip>
      <Tooltip as="div" text={rangeTip(spell.range)}><dt>Range</dt><dd>{spell.range}</dd></Tooltip>
      <Tooltip as="div" text={componentsTip(spell.components)}><dt>Components</dt><dd>{spell.components}</dd></Tooltip>
      <Tooltip as="div" text={durationTip(spell.duration)}><dt>Duration</dt><dd>{spell.duration}</dd></Tooltip>
    </dl>
  );
}

/** Healing and temporary Hit Points have no damage type — their own icon key and label. */
const KIND_ICON = { heal: 'healing', tempHp: 'temphp' } as const;
const KIND_LABEL = { heal: 'Healing', tempHp: 'Temp HP' } as const;

const fmtAvg = (n: number) => String(Math.round(n * 10) / 10);

/** The spell's damage rolls: coloured type icons, the dice, and the lowest–highest and average each can deal. Bookmarks switch the level it's read at. */
export function SpellDamage({ spell, startLevel, maxLevel, fixed, level: controlled, onLevel, levels }: {
  spell: Spell;
  /** Read it at this level first (the caster's own) — defaults to the base. */
  startLevel?: number;
  /** No bookmark above this level (the highest slot the caster has). */
  maxLevel?: number;
  /** Read at startLevel only, with no bookmarks (a known cantrip at the character's level). */
  fixed?: boolean;
  /** Controlled: the level it's read at and cast at (the sheet's slot choice), set by the bookmarks. */
  level?: number | undefined;
  onLevel?: (level: number) => void;
  /** Only these levels get a bookmark (the slots the caster can spend right now). */
  levels?: number[];
}) {
  const [ownLevel, setOwnLevel] = useState(Math.max(baseLevel(spell), startLevel ?? 0));
  const level = controlled ?? ownLevel;
  const setLevel = (l: number) => (onLevel ? onLevel(l) : setOwnLevel(l));
  const tiers = useMemo(() => spellDamageTiers(spell), [spell]);
  const lines = spellDamageLines(spell, level);
  if (lines.length === 0) return null;
  const counted = lines.filter(l => !l.extra && l.kind === 'damage'); // healing and Temp HP don't add to a damage total
  const save = spell.combat?.resolution === 'save' ? spell.combat.save : undefined;
  const marks = fixed ? [] : [baseLevel(spell), ...tiers.filter(t => maxLevel === undefined || t <= maxLevel)].filter(l => !levels || levels.includes(l));
  const what = spell.level === 0 ? 'Character level' : 'Cast with a slot of level';
  const active = marks.length ? Math.max(...marks.filter(m => m <= level)) : level; // a level between bookmarks lights the one below it
  return (
    <div className="spells-dmg">
      <div className="spells-dmg-head">
        <span className="spells-dmg-title">
          {(['damage', 'heal', 'tempHp'] as const).filter(k => lines.some(l => l.kind === k)).map((k, i) => (
            <span key={k}>{i > 0 && ' · '}<Tooltip text={VALUE_TIPS[k]}>{VALUE_TITLES[k]}</Tooltip></span>
          ))}
        </span>
        {save && counted.length > 0 && (
          <Tooltip as="span" className="spells-tag" text={save.halfOnSave
            ? `Each target makes a ${save.ability.toUpperCase()} saving throw against your spell save DC. A failure takes the full damage, a success half.`
            : `Each target makes a ${save.ability.toUpperCase()} saving throw against your spell save DC. A success takes no damage.`}>
            {save.ability.toUpperCase()} save · {save.halfOnSave ? 'Half on save' : 'No damage on save'}
          </Tooltip>
        )}
        {marks.length > 1 && (
          <div className="spells-dmg-marks" role="group" aria-label={what}>
            {marks.map(l => (
              <Tooltip key={l} as="button" text={`${what} ${l}`} aria-pressed={l === active}
                className={`spells-dmg-mark${l === active ? ' spells-dmg-mark--on' : ''}`} onClick={() => setLevel(l)}>{l}</Tooltip>
            ))}
          </div>
        )}
      </div>
      {lines.map((l, i) => (
        <div key={i} className="spells-dmg-row">
          <Tooltip text={l.kind === 'damage' ? l.types.join(' / ') : KIND_LABEL[l.kind]} className="spells-dmg-icons">
            {l.kind === 'damage'
              ? l.types.map(t => <DamageTypeIcon key={t} type={t} className={`spells-dmg-icon damage-tile--${t.toLowerCase()}`} />)
              : <DamageTypeIcon type={KIND_ICON[l.kind]} className={`spells-dmg-icon spells-dmg-icon--${KIND_ICON[l.kind]}`} />}
          </Tooltip>
          <span className="spells-dmg-dice">{l.dice}{l.plusMod && <span className="spells-dmg-mod">{l.dice ? ' + mod' : 'spell mod'}</span>}</span>
          <span className="spells-dmg-type">{l.kind !== 'damage' ? KIND_LABEL[l.kind] : l.types.length > 2 ? 'your choice of type' : l.types.join(' / ')}{l.note && <span className="spells-dmg-note"> · {l.note}</span>}</span>
          {l.max > 0 ? <Tooltip text={`${RANGE_PILL_TIP}
${AVG_TIP}`} className="spells-dmg-range">{l.min}–{l.max}<span className="spells-dmg-avg">avg {fmtAvg(l.avg)}</span></Tooltip> : <span />}
        </div>
      ))}
      {counted.length > 1 && (
        <div className="spells-dmg-row spells-dmg-total">
          <span className="spells-dmg-type">Total</span>
          <Tooltip text={`${RANGE_PILL_TIP}
${AVG_TIP}`} className="spells-dmg-range">{counted.reduce((n, l) => n + l.min, 0)}–{counted.reduce((n, l) => n + l.max, 0)}<span className="spells-dmg-avg">avg {fmtAvg(counted.reduce((n, l) => n + l.avg, 0))}</span></Tooltip>
        </div>
      )}
    </div>
  );
}
