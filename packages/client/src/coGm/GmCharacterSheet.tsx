import { useEffect, useMemo, useState } from 'react';
import {
  calcACBreakdown, characterDamageResistances, characterLanguages, characterSenses, classLabel, flattenInventory, hasHeroicInspiration,
  isWeapon, speedFt, spellSlotTable, spellSlotsLeft, type Character, type Spell, type SpellAcEffect,
} from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { API, mod, modNum } from '../characterSheet/helpers.tsx';
import {
  SENSE_LABEL, STAT_KEYS, armorTrainingLabel, featureGroups, passiveScore, profBonus, saveLines, signed, skillLines, toolList, weaponTrainingLabel,
} from '../characterSheet/sheetNumbers.ts';
import { STAT_NAMES } from '../character-creation/srd.ts';

type Tab = 'stats' | 'inventory' | 'spells' | 'features' | 'backstory';
const TABS: { tab: Tab; label: string }[] = [
  { tab: 'stats', label: 'Stats' }, { tab: 'inventory', label: 'Inventory' }, { tab: 'spells', label: 'Spells' },
  { tab: 'features', label: 'Features' }, { tab: 'backstory', label: 'Backstory' },
];
const COINS = ['platinum', 'gold', 'electrum', 'silver', 'bronze'] as const;
const levelName = (level: number) => (level === 0 ? 'Cantrips' : `Level ${level}`);

export const portraitOf = (c: Character) =>
  (c.portraitPath ? `${API}/api/campaigns/${c.campaignId}/party/${c.portraitPath.split('/')[1] ?? c.id}/portrait` : null);

function Stats({ c }: { c: Character }) {
  const skills = skillLines(c);
  const training: [string, string][] = [
    ['Weapons', weaponTrainingLabel(c)], ['Armor', armorTrainingLabel(c)], ['Tools', toolList(c).join(', ') || 'None'],
    ['Languages', characterLanguages(c).join(', ')],
    ['Senses', [...characterSenses(c).map(s => `${SENSE_LABEL[s.kind]} ${s.rangeFt}ft`), `Passive Perception ${passiveScore(skills, 'Perception')}`, `Passive Insight ${passiveScore(skills, 'Insight')}`].join(', ')],
    ['Damage Resistances', characterDamageResistances(c).join(', ') || 'None'],
  ];
  return (
    <>
      <div className="sheet-stats">
        {STAT_KEYS.map((key, i) => (
          <div key={key} className="stat-card">
            <div className="stat-card-name">{STAT_NAMES[i]}</div>
            <div className="stat-card-score">{c.stats[key]}</div>
            <div className="stat-card-mod">{mod(c.stats[key])}</div>
          </div>
        ))}
      </div>
      <div className="sheet-body">
        <div>
          <p className="sheet-section-title">Saving Throws</p>
          {saveLines(c).map(s => (
            <div key={s.key} className="sheet-save-row">
              <span className={`sheet-save-dot${s.proficient ? ' sheet-save-dot--filled' : ''}`} />
              <span className="sheet-save-label">{s.name}</span>
              <span className="sheet-save-val">{signed(s.bonus)}</span>
            </div>
          ))}
          <p className="sheet-section-title sheet-section-title--spaced">Proficiencies &amp; Training</p>
          <div className="sheet-proficiency-block">
            {training.map(([label, value]) => (
              <div key={label} className="sheet-proficiency-row">
                <span className="sheet-proficiency-label">{label}</span>
                <span className="sheet-proficiency-value">{value}</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <p className="sheet-section-title">Ability Checks</p>
          {skills.map(s => (
            <div key={s.name} className="sheet-save-row">
              <span className={`sheet-save-dot${s.expert ? ' sheet-save-dot--expert' : s.proficient ? ' sheet-save-dot--filled' : ''}`} />
              <span className="sheet-save-label">{s.name}</span>
              <span className="sheet-save-val sheet-save-stat">{s.stat}</span>
              <span className="sheet-save-val">{signed(s.bonus)}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function Inventory({ c }: { c: Character }) {
  const worn = new Set(Object.values(c.equipment ?? {}).filter(Boolean));
  // Containers' contents too, under what holds them.
  const items = flattenInventory(c.inventory ?? []);
  const coins = COINS.filter(d => (c[d] ?? 0) > 0).map(d => `${c[d]} ${d}`);
  return (
    <>
      <p className="sheet-section-title">Coin</p>
      <p>{coins.join(', ') || 'None'}</p>
      <p className="sheet-section-title sheet-section-title--spaced">Carried</p>
      {!items.length && <p className="gm-hint">Carrying nothing.</p>}
      {items.map((i, n) => (
        <div key={`${i.id}-${n}`} className="sheet-feature">
          <div className="sheet-feature-name">
            {i.name}{i.quantity > 1 && ` ×${i.quantity}`}
            {worn.has(i.id) && <span className="sheet-feature-uses">Equipped</span>}
            {isWeapon(i) && <span className="sheet-feature-level"> · {i.damage} {i.damageType}</span>}
          </div>
          {i.description && <div className="sheet-feature-desc">{i.description}</div>}
        </div>
      ))}
    </>
  );
}

function Spells({ c }: { c: Character }) {
  const [all, setAll] = useState<Spell[]>([]);
  useEffect(() => {
    let live = true;
    fetch(`${API}/api/spells`).then(r => r.json() as Promise<Spell[]>).then(s => { if (live) setAll(s); }, () => {});
    return () => { live = false; };
  }, []);
  const table = spellSlotTable(c), left = spellSlotsLeft(c);
  const byName = useMemo(() => new Map(all.map(s => [s.name, s])), [all]);
  const known = [...(c.spells ?? [])].sort();
  const levels = [...new Set(known.flatMap(n => byName.get(n)?.level ?? []))].sort((a, b) => a - b);
  const learned = (c.spellbook ?? []).filter(n => !known.includes(n));
  return (
    <>
      <p className="sheet-section-title">Spell Slots</p>
      <p>{[
        ...table.slots.flatMap((max, i) => (max ? [`Level ${i + 1}: ${left.slots[i]}/${max}`] : [])),
        ...(table.pact ? [`Pact (level ${table.pact.level}): ${left.pact}/${table.pact.count}`] : []),
      ].join(' · ') || 'None'}</p>
      {levels.map(level => (
        <div key={level} className="sheet-feature-group">
          <p className="sheet-feature-group-title">{levelName(level)}</p>
          {known.filter(n => byName.get(n)?.level === level).map(n => (
            <details key={n} className="sheet-feature">
              <summary className="sheet-feature-name">{n}</summary>
              <div className="sheet-feature-desc">{byName.get(n)?.text}</div>
            </details>
          ))}
        </div>
      ))}
      {learned.length > 0 && <><p className="sheet-section-title">In the Spellbook, Not Prepared</p><p>{learned.join(', ')}</p></>}
      {!known.length && !learned.length && <p className="gm-hint">No spells.</p>}
    </>
  );
}

function Features({ c }: { c: Character }) {
  return featureGroups(c).map(g => (
    <div key={g.title} className="sheet-feature-group">
      <p className="sheet-feature-group-title">{g.title}</p>
      {g.features.map((f, i) => (
        <div key={`${f.name}-${i}`} className="sheet-feature">
          <div className="sheet-feature-name">
            {f.name}{f.meta && <span className="sheet-feature-level"> · {f.meta}</span>}{f.uses && <span className="sheet-feature-uses">{f.uses}</span>}
          </div>
          <div className="sheet-feature-desc">{f.description}</div>
          {f.chosen.length > 0 && <div className="sheet-feature-desc"><strong>Chosen:</strong> {f.chosen.join(', ')}</div>}
        </div>
      ))}
    </div>
  ));
}

/** A hero's sheet as the GM sees it (docs/CO-GM.md, Party): the numbers the player's own sheet shows (characterSheet/
 * sheetNumbers.ts), read only. Rolling, casting and equipping stay the player's. */
export default function GmCharacterSheet({ c, acEffects }: { c: Character; /** Spells holding their AC up now. */ acEffects: SpellAcEffect[] }) {
  const [tab, setTab] = useState<Tab>('stats');
  const portrait = portraitOf(c);
  const max = c.maxHp ?? 0, hp = c.currentHp ?? max;
  const strip: [string, string, boolean?][] = [
    ['HP', `${hp} / ${max}`, hp < max], ...(c.tempHp ? [['Temp', `+${c.tempHp}`] as [string, string]] : []),
    ['AC', `${calcACBreakdown(c, acEffects).total}`], ['Init', signed(modNum(c.stats.dex) + (c.initiativeBonus ?? 0))], ['Speed', `${speedFt(c)} ft`],
    ['Prof', `+${profBonus(c)}`], ['XP', (c.xp ?? 0).toLocaleString()], ...(c.exhaustion ? [['Exhaustion', `${c.exhaustion}`, true] as [string, string, boolean]] : []),
  ];
  return (
    <article className="gm-sheet" aria-label={`${c.name}'s sheet`}>
      <header className="sheet-topbar">
        {portrait ? <img className="sheet-portrait" src={portrait} alt="" /> : <div className="sheet-portrait-placeholder" />}
        <div className="sheet-identity">
          <h2 className="sheet-name">{c.name}</h2>
          <p className="sheet-subtitle">{classLabel(c)} · {c.species} · {c.background}{c.deathState ? ' · Dead' : ''}</p>
          {hasHeroicInspiration(c) && <p className="sheet-inspiration"><span className="sheet-inspiration-star" aria-hidden="true">★</span>Heroic Inspiration</p>}
        </div>
      </header>
      <dl className="gm-sheet-strip">
        {strip.map(([label, value, bad]) => (
          <div key={label}><dt className="sheet-hp-strip-label">{label}</dt><dd className={`sheet-hp-strip-value${bad ? ' sheet-hp-strip-value--damaged' : ''}`}>{value}</dd></div>
        ))}
      </dl>
      <div className="sheet-tabs" role="tablist" aria-label="Sheet">
        {TABS.map(t => (
          <Button key={t.tab} variant="ghost" role="tab" aria-selected={tab === t.tab} className={`sheet-tab${tab === t.tab ? ' sheet-tab--active' : ''}`} onClick={() => setTab(t.tab)}>{t.label}</Button>
        ))}
      </div>
      <div className="gm-sheet-body">
        {tab === 'stats' && <Stats c={c} />}
        {tab === 'inventory' && <Inventory c={c} />}
        {tab === 'spells' && <Spells c={c} />}
        {tab === 'features' && <Features c={c} />}
        {tab === 'backstory' && <p className="sheet-backstory-text">{c.backstory?.trim() || 'No backstory recorded.'}</p>}
      </div>
    </article>
  );
}
