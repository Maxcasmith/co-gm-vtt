import { useState } from 'react';
import { BOSS_BRICKS, PICKABLE_ROLES, unitStepFloor, type BossAiPart, type EnemyStatBlock, type GmUnit, type GmUnitRank, type GmUnitRole } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { API } from './gmFetch.ts';
import type { EncounterDesignState } from './useEncounterDesign.ts';
import MonsterSearch, { crText } from './MonsterSearch.tsx';
import UnitBricks from './UnitBricks.tsx';
import BossBricks from './BossBricks.tsx';
import BossSetbacks from './BossSetbacks.tsx';
import WeaknessEditor from './WeaknessEditor.tsx';
import { BossActions, BossAreas, BossAttacks } from './BossPieces.tsx';
import ImageCropModal from '../character-creation/ImageCropModal.tsx';

const ROLES = PICKABLE_ROLES.filter((r): r is GmUnitRole => r !== 'Civilian');
const RANKS: [GmUnitRank, string][] = [['minion', 'Minion'], ['regular', 'Regular'], ['heavy', 'Heavy']];
/** Most bodies of one kind (api coGm/encounterPrice.ts MAX_BODIES). */
const MAX_COUNT = 30;
const NO_BRICKS = Object.fromEntries(BOSS_BRICKS.map(b => [b, 0])) as NonNullable<GmUnit['boss']>['bought'];

interface Props {
  d: EncounterDesignState;
  unit: GmUnit;
  campaignId: string;
  platform: Platform;
  /** The game's Dungeons and Images switches (or the VDM tagged in): the AI may write parts, and draw. */
  ai: { dungeons: boolean; images: boolean };
}

/**
 * The right column of Encounter Design (docs/CO-GM.md): one kind of creature, priced against its own purse — a boss
 * against the boss pool — which the encounter's purse doesn't touch. Save Creature puts it in the encounter.
 */
export default function UnitEditor({ d, unit, campaignId, platform, ai }: Props) {
  const [types, setTypes] = useState<GmUnitRole[]>([unit.role]);
  const [idea, setIdea] = useState('');
  const [cropFile, setCropFile] = useState<File | null>(null);
  const base = unit.base;
  const boss = unit.boss;
  const p = d.unitPrice;
  const edit = (patch: Partial<GmUnit>) => d.editUnit(u => ({ ...u, ...patch }));
  const field = <K extends keyof EnemyStatBlock>(key: K, value: EnemyStatBlock[K]) => d.editUnit(u => ({ ...u, base: { ...u.base, [key]: value } }));
  /** A boss ticks types on and off; any other creature is one type, the pick replacing it. */
  const pickType = (role: GmUnitRole, on: boolean) => {
    const next = !boss ? [role] : on ? [...types.filter(t => t !== role), role] : types.filter(t => t !== role);
    setTypes(next);
    d.applyTypes(next);
  };
  const aiPart = (part: BossAiPart, label: string, extra: { idea?: string; index?: number } = {}) => ai.dungeons && (
    <Button size="sm" variant="outline" color="secondary" disabled={!!d.busy || !base.name.trim()} onClick={() => d.bossAi(part, extra)}>{`AI: ${label}`}</Button>
  );

  return (
    <section className="gm-panel gm-unit-editor" aria-label="Creature">
      {/* Its token, top left: click the square to pick a picture and crop it, as a hero's portrait in character creation. */}
      <div className="portrait-name-row">
        <label className={`inline-portrait-drop gm-token-drop${d.busy === 'picture' ? ' inline-portrait-drop--loading' : ''}`} aria-label="Token picture"
          onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) setCropFile(f); }}>
          {base.portraitSrc
            ? <img src={`${API}${base.portraitSrc}`} className="inline-portrait-preview" alt={`${base.name} token`} />
            : <span className="portrait-upload-hint">{d.busy === 'picture' ? 'Uploading…' : '+ Token'}</span>}
          <input type="file" accept="image/png,image/jpeg,image/webp" className="portrait-file-input" disabled={d.busy === 'picture'}
            onChange={e => { const f = e.target.files?.[0]; if (f) setCropFile(f); e.target.value = ''; }} />
        </label>
        <div className="portrait-name-fields">
          <h2 className="gm-panel-title">{base.name.trim() || 'Unnamed creature'}</h2>
          {/* One number: what's left of its own budget, negative once it's over. Priced as it's edited. */}
          {p ? <p className={`gm-boss-score${p.budget < p.spent ? ' gm-boss-over' : ''}`} role="status" aria-label="Creature budget">{`Creature budget: ${p.budget - p.spent}`}</p> : <p className="gm-hint">Creature budget: …</p>}
          {p && <p className="gm-hint">{`CR ${crText(p.cr)} · ${p.numbers.hp} HP · AC ${p.numbers.ac} · +${p.numbers.hit} to hit · ${p.numbers.attacks} attack${p.numbers.attacks === 1 ? '' : 's'} for ${p.numbers.round} a round`}</p>}
          {ai.images && <Button size="sm" variant="outline" color="secondary" disabled={!!d.busy || !base.name.trim() || !base.appearance?.trim()} onClick={d.drawPicture}>AI: Draw Token</Button>}
        </div>
      </div>
      <ImageCropModal file={cropFile} onCancel={() => setCropFile(null)} onConfirm={base64 => { setCropFile(null); d.uploadPicture(base64); }} />

      <MonsterSearch campaignId={campaignId} platform={platform} onPick={d.pickMonster} />
      {ai.dungeons && (
        <div className="gm-row">
          <label className="gm-field">Idea for the AI
            <input className="modal-input" placeholder="What it is — for a boss's lair actions, what is in its room" maxLength={1000} value={idea} onChange={e => setIdea(e.target.value)} />
          </label>
          <Button size="sm" variant="outline" color="secondary" disabled={!!d.busy || (!!boss && !base.name.trim())} onClick={() => d.generateUnit(idea)}>
            {boss ? 'AI: Generate Whole Boss' : 'AI: Generate Creature'}
          </Button>
        </div>
      )}

      <label className="gm-check">
        <input type="checkbox" checked={!!boss} onChange={e => edit(e.target.checked ? { boss: { bought: { ...NO_BRICKS } }, count: 1 } : { boss: undefined })} />
        Is boss (setbacks, set pieces, lair actions, several unit types)
      </label>
      {boss && d.bosses.length > 0 && (
        <label className="gm-field">Start from a saved boss
          <select className="modal-input" value="" onChange={e => e.target.value && d.loadBoss(e.target.value)}>
            <option value="">Pick one…</option>
            {d.bosses.map(b => <option key={b.id} value={b.id}>{`${b.name} (CR ${crText(b.cr)})`}</option>)}
          </select>
        </label>
      )}

      {boss ? (
        <fieldset className="gm-fieldset">
          <legend>Unit types (moves and stats)</legend>
          {ROLES.map(r => (
            <label key={r} className="gm-check"><input type="checkbox" checked={types.includes(r)} onChange={e => pickType(r, e.target.checked)} />{r}</label>
          ))}
        </fieldset>
      ) : (
        <div className="gm-row">
          <label className="gm-field">Unit type (moves and stats)
            <select className="modal-input" value={unit.role} onChange={e => pickType(e.target.value as GmUnitRole, true)}>
              {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <label className="gm-field">Rank
            <select className="modal-input" value={unit.rank} onChange={e => edit({ rank: e.target.value as GmUnitRank })}>
              {RANKS.map(([r, label]) => <option key={r} value={r}>{label}</option>)}
            </select>
          </label>
          <label className="gm-field">How many
            <input type="number" min={1} max={MAX_COUNT} className="modal-input gm-pick-count" value={unit.count}
              onChange={e => edit({ count: Math.min(MAX_COUNT, Math.max(1, Math.floor(Number(e.target.value) || 1))) })} />
          </label>
        </div>
      )}

      <label className="gm-field">Name
        <input className="modal-input" maxLength={80} value={base.name} onChange={e => field('name', e.target.value)} />
      </label>
      <label className="gm-field">Appearance
        <textarea className="modal-input" placeholder="What it looks like — the AI draws its picture from this" value={base.appearance ?? ''} onChange={e => field('appearance', e.target.value)} />
      </label>

      {boss ? (
        <>
          <label className="gm-field">Lore
            <textarea className="modal-input" placeholder="Who it is, what it wants" value={base.lore ?? ''} onChange={e => field('lore', e.target.value)} />
          </label>
          {ai.dungeons && <p className="gm-row">{aiPart('concept', 'Concept', { idea })}</p>}
          <WeaknessEditor weakness={boss.weakness} onChange={weakness => edit({ boss: { ...boss, weakness } })} />
          <h3 className="gm-boss-heading">What it buys</h3>
          <BossBricks bought={boss.bought} price={p?.boss ?? null} onBuy={(b, by) => edit({ boss: { ...boss, bought: { ...boss.bought, [b]: Math.max(0, boss.bought[b] + by) } } })} />
        </>
      ) : (
        <>
          <h3 className="gm-boss-heading">What it buys</h3>
          <UnitBricks upgrades={unit.upgrades} price={p} onBuy={(k, by) => edit({ upgrades: { ...unit.upgrades, [k]: Math.max(unitStepFloor(k), unit.upgrades[k] + by) } })} />
        </>
      )}

      <h3 className="gm-boss-heading">Attacks {boss && aiPart('stats', 'Stats')}</h3>
      <BossAttacks attacks={base.attacks} onChange={a => field('attacks', a)} />
      <h3 className="gm-boss-heading">Actions {boss && aiPart('actions', 'Actions')}</h3>
      {!boss && <p className="gm-hint">Each action it keeps is bought from its budget.</p>}
      <BossActions actions={base.actions ?? []} onChange={a => field('actions', a)} />
      {boss && (
        <>
          <h3 className="gm-boss-heading">Set pieces {aiPart('setpieces', 'Set Pieces')}</h3>
          <BossAreas kind="set piece" areas={base.battlefieldActions ?? []} onChange={a => field('battlefieldActions', a)} />
          <h3 className="gm-boss-heading">Setbacks {aiPart('setbacks', 'Setbacks')}</h3>
          <BossSetbacks setbacks={base.setbacks ?? []} onChange={s => field('setbacks', s)} onAiCommands={ai.dungeons ? index => d.bossAi('setbacks', { index }) : undefined} />
          <h3 className="gm-boss-heading">Lair actions {aiPart('lair', 'Lair Actions', { idea })}</h3>
          <BossAreas kind="lair action" areas={base.lairActions ?? []} onChange={a => field('lairActions', a)} />
          <h3 className="gm-boss-heading">Loot {aiPart('loot', 'Loot')}</h3>
          {base.loot && (
            <p className="gm-row">
              {`${base.loot.name} (${base.loot.base}, ${base.loot.damage}) — ${base.loot.description}`}
              <Button size="sm" variant="ghost" color="danger" aria-label="Remove loot" onClick={() => field('loot', undefined)}>✕</Button>
            </p>
          )}
          {ai.dungeons && <p className="gm-row">{aiPart('parts', 'Which Part Holds What')}</p>}
        </>
      )}

      <div className="gm-row">
        <Button disabled={!base.name.trim() || !!d.busy} onClick={d.saveUnit}>Save Creature</Button>
        <Button variant="outline" color="danger" onClick={() => d.removeUnit(unit.id)}>Remove From Encounter</Button>
      </div>
    </section>
  );
}
