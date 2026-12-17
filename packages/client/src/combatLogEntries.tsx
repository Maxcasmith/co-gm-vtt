import { useEffect, useState } from 'react';
import type { CombatLogPayload } from './events.ts';
import { on } from './events.ts';
import { coverNote, type AttackResult } from 'shared';
import { RollRows, fmtBonus } from './RollBreakdown.tsx';

/** Entries kept — older ones are dropped as new ones land, so a long session's log can't slow the table down. */
const COMBAT_LOG_MAX = 150;

/** Plain-text lines (kind: 'text') only land in the log while showText is on — the structured attack/spell cards always do. */
export function useCombatLogEntries(showText: boolean): CombatLogPayload[] {
  // ponytail: no persistence — logs reset on mount, intentionally session-only
  const [entries, setEntries] = useState<CombatLogPayload[]>([]);

  useEffect(() => {
    return on('vtt:combat:log', entry => {
      if (entry.kind === 'text' && !showText) return;
      setEntries(prev => [...prev.slice(1 - COMBAT_LOG_MAX), entry]);
    });
  }, [showText]);

  useEffect(() => {
    return on('vtt:combat:attack:result', result => {
      setEntries(prev => [...prev.slice(1 - COMBAT_LOG_MAX), {
        kind: 'attack',
        timestamp: Date.now(),
        attackerName: result.attackerName,
        weaponName: result.weaponName,
        breakdown: result.breakdown,
        statName: result.statName,
        total: result.total,
        ac: result.ac,
        cover: result.cover,
        hit: result.hit,
        damage: result.damage,
        damageRoll: result.damageRoll,
        damageType: result.damageType,
        damageFormula: result.damageFormula,
        extraDamage: result.extraDamage,
        dealt: result.dealt,
        damageStatBonus: result.damageStatBonus,
        bonusSpellName: result.bonusSpellName,
        bonusDamage: result.bonusDamage,
        bonusDamageType: result.bonusDamageType,
        critRolls: result.critRolls,
        resistances: result.resistances,
        targetName: result.targetName,
      }]);
    });
  }, []);

  useEffect(() => {
    return on('vtt:combat:spell:attack:result', result => {
      setEntries(prev => [...prev.slice(1 - COMBAT_LOG_MAX), {
        kind: 'spell-attack',
        timestamp: Date.now(),
        attackerName: result.attackerName,
        spellName: result.spellName,
        breakdown: result.breakdown,
        total: result.total,
        ac: result.ac,
        cover: result.cover,
        hit: result.hit,
        damage: result.damage,
        damageRoll: result.damageRoll,
        damageType: result.damageType,
        damageFormula: result.damageFormula,
        bonusSpellName: result.bonusSpellName,
        bonusDamage: result.bonusDamage,
        bonusDamageType: result.bonusDamageType,
        critRolls: result.critRolls,
        resistances: result.resistances,
        targetName: result.targetName,
      }]);
    });
  }, []);

  useEffect(() => {
    return on('vtt:combat:spell:save:result', result => {
      setEntries(prev => [...prev.slice(1 - COMBAT_LOG_MAX), {
        kind: 'spell-save',
        timestamp: Date.now(),
        casterName: result.casterName,
        spellName: result.spellName,
        dc: result.dc,
        outcomes: result.outcomes,
      }]);
    });
  }, []);

  return entries;
}

/** A crit doubles the dice: "1d8" reads "2d8", "2d6+1" reads "4d6+1". */
const doubleDice = (formula: string) => formula.replace(/^(\d+)d/, (_, n: string) => `${Number(n) * 2}d`);

/** What landed of each type of a hit that had several: "6 Slashing + 2 Fire". */
const landedText = (dealt: NonNullable<AttackResult['dealt']>) => dealt.map(d => `${d.amount} ${d.damageType ?? 'damage'}`).join(' + ');

/** The damage-dice line — on a crit, one box per pass of the dice side by side, plus any flat part. */
function DamageDiceRow({ name, formula, damageRoll, critRolls }: { name: string; formula: string | undefined; damageRoll: number; critRolls: number[] | undefined }) {
  if (!critRolls?.length) {
    return (
      <div className="combat-log-breakdown-row">
        <span>{name} ({formula ?? 'die'})</span>
        <span className="combat-log-breakdown-box">{damageRoll}</span>
      </div>
    );
  }
  const flat = damageRoll - critRolls.reduce((sum, r) => sum + r, 0);
  return (
    <div className="combat-log-breakdown-row">
      <span>{name} ({formula ? doubleDice(formula) : 'dice'})</span>
      <span className="combat-log-breakdown-boxes">
        {critRolls.map((r, i) => <span key={i} className="combat-log-breakdown-box">{r}</span>)}
        {flat !== 0 && <span className="combat-log-breakdown-box">{fmtBonus(flat)}</span>}
      </span>
    </div>
  );
}

/** Every resistance/vulnerability that changed the hit, then any damage type an immunity zeroed, then what actually landed. */
function ResistanceRows({ resistances, damage, damageType }: { resistances: { label: string; before: number; after: number }[] | undefined; damage: number; damageType: string | undefined }) {
  if (!resistances?.length) return null;
  const immune = resistances.filter(r => r.before > 0 && r.after === 0);
  const rest = resistances.filter(r => !immune.includes(r));
  return (
    <div className="combat-log-attack-breakdown combat-log-attack-breakdown--damage">
      {rest.length > 0 && <div className="combat-log-resistances-title">Resistances</div>}
      {rest.map((r, i) => (
        <div key={i} className="combat-log-breakdown-row">
          <span>{r.label}</span>
          <span>{r.before} → {r.after}</span>
        </div>
      ))}
      {immune.length > 0 && <div className="combat-log-resistances-title">Damage immunities</div>}
      {immune.map((r, i) => (
        <div key={i} className="combat-log-breakdown-row">
          <span>{damageType ?? r.label}</span>
          <span>{r.before} → {r.after}</span>
        </div>
      ))}
      <div className="combat-log-attack-vs">
        <span>Final</span>
        <span>{damage} {damageType ?? 'damage'}</span>
      </div>
    </div>
  );
}

export function CombatLogEntries({ entries }: { entries: CombatLogPayload[] }) {
  return (
    <>
      {entries.map((entry, i) => {
        if (entry.kind === 'attack') {
          return (
            <div key={i} className="combat-log-entry combat-log-entry--attack">
              <span className="combat-log-time">
                {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
              <div className="combat-log-attack-card">
                <div className="combat-log-attack-header">
                  <span className="combat-log-attack-action">{entry.attackerName} — {entry.weaponName}</span>
                  <span className={`combat-log-attack-total ${entry.hit ? 'combat-log-attack-total--hit' : 'combat-log-attack-total--miss'}`}>
                    {entry.total}
                  </span>
                </div>

                <div className="combat-log-attack-breakdown">
                  <RollRows breakdown={entry.breakdown} />

                  <div className="combat-log-attack-vs">
                    <span>vs. {entry.targetName}</span>
                    <span>AC {entry.ac}{coverNote(entry.cover) && ` (${coverNote(entry.cover)})`}</span>
                  </div>
                </div>

                {entry.hit && entry.damage != null && entry.damageRoll != null ? (
                  <div className="combat-log-damage-section">
                    <div className="combat-log-damage-total">
                      {entry.dealt ? `${entry.damage} damage` : `${entry.damage} ${entry.damageType ?? 'damage'}`}
                      {entry.dealt && <div className="combat-log-breakdown-row">{landedText(entry.dealt)}</div>}
                    </div>
                    <div className="combat-log-attack-breakdown combat-log-attack-breakdown--damage">
                      <DamageDiceRow name={entry.weaponName} formula={entry.damageFormula} damageRoll={entry.damageRoll} critRolls={entry.critRolls} />
                      {entry.extraDamage?.map((e, j) => <DamageDiceRow key={j} name={e.damageType} formula={e.formula} damageRoll={e.roll} critRolls={e.critRolls} />)}
                      {entry.damageStatBonus != null && entry.damageStatBonus !== 0 && (
                        <div className="combat-log-breakdown-row">
                          <span>{entry.statName} bonus</span>
                          <span className="combat-log-breakdown-box">{fmtBonus(entry.damageStatBonus)}</span>
                        </div>
                      )}
                      {entry.bonusDamage != null && (
                        <div className="combat-log-breakdown-row">
                          <span>{entry.bonusSpellName} ({entry.bonusDamageType ?? 'bonus'})</span>
                          <span className="combat-log-breakdown-box">+{entry.bonusDamage}</span>
                        </div>
                      )}
                    </div>
                    <ResistanceRows resistances={entry.resistances} damage={entry.damage} damageType={entry.dealt ? undefined : entry.damageType} />
                  </div>
                ) : !entry.hit ? (
                  <div className="combat-log-attack-miss">Miss</div>
                ) : null}
              </div>
            </div>
          );
        }
        if (entry.kind === 'spell-attack') {
          return (
            <div key={i} className="combat-log-entry combat-log-entry--attack">
              <span className="combat-log-time">
                {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
              <div className="combat-log-attack-card">
                <div className="combat-log-attack-header">
                  <span className="combat-log-attack-action">{entry.attackerName} — {entry.spellName}</span>
                  <span className={`combat-log-attack-total ${entry.hit ? 'combat-log-attack-total--hit' : 'combat-log-attack-total--miss'}`}>
                    {entry.total}
                  </span>
                </div>

                <div className="combat-log-attack-breakdown">
                  {entry.breakdown ? <RollRows breakdown={entry.breakdown} /> : <span>Automatic hit — no attack roll</span>}

                  <div className="combat-log-attack-vs">
                    <span>vs. {entry.targetName}</span>
                    <span>AC {entry.ac}{coverNote(entry.cover) && ` (${coverNote(entry.cover)})`}</span>
                  </div>
                </div>

                {entry.hit && entry.damage != null && entry.damageRoll != null ? (
                  <div className="combat-log-damage-section">
                    <div className="combat-log-damage-total">
                      {entry.damage} {entry.damageType ?? 'damage'}
                    </div>
                    <div className="combat-log-attack-breakdown combat-log-attack-breakdown--damage">
                      <DamageDiceRow name={entry.spellName} formula={entry.damageFormula} damageRoll={entry.damageRoll} critRolls={entry.critRolls} />
                      {entry.bonusDamage != null && (
                        <div className="combat-log-breakdown-row">
                          <span>{entry.bonusSpellName} ({entry.bonusDamageType ?? 'bonus'})</span>
                          <span className="combat-log-breakdown-box">+{entry.bonusDamage}</span>
                        </div>
                      )}
                    </div>
                    <ResistanceRows resistances={entry.resistances} damage={entry.damage} damageType={entry.damageType} />
                  </div>
                ) : !entry.hit ? (
                  <div className="combat-log-attack-miss">Miss</div>
                ) : null}
              </div>
            </div>
          );
        }
        if (entry.kind === 'spell-save') {
          return (
            <div key={i} className="combat-log-entry combat-log-entry--attack">
              <span className="combat-log-time">
                {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
              <div className="combat-log-attack-card combat-log-spell-save-card">
                <div className="combat-log-attack-header">
                  <span className="combat-log-attack-action">{entry.casterName} — {entry.spellName}</span>
                  <span className="combat-log-spell-save-dc">DC {entry.dc}</span>
                </div>
                {entry.outcomes.map((o, oi) => (
                  <div key={oi} className="combat-log-spell-save-outcome">
                    <div className="combat-log-attack-header">
                      <span className="combat-log-spell-save-target">{o.targetName} — {o.saved ? 'Save' : 'Fail'}{o.conditionsApplied?.length ? ` (${o.conditionsApplied.join(', ')})` : ''}</span>
                    </div>
                    <div className="combat-log-attack-breakdown">
                      {o.breakdown && <RollRows breakdown={o.breakdown} />}
                      <div className="combat-log-attack-vs">
                        <span>Total</span>
                        <span>{o.total} vs DC {o.dc}</span>
                      </div>
                    </div>
                    {o.damage != null && (
                      <div className="combat-log-damage-section">
                        <div className="combat-log-damage-total">{o.damage} {o.damageType ?? 'damage'}</div>
                        <ResistanceRows resistances={o.resistances} damage={o.damage} damageType={o.damageType} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          );
        }
        if (entry.kind === 'roll') {
          return (
            <div key={i} className="combat-log-entry combat-log-entry--attack">
              <span className="combat-log-time">
                {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
              <div className="combat-log-attack-card">
                <div className="combat-log-attack-header">
                  <span className="combat-log-attack-action">{entry.actorName} — {entry.label}</span>
                  <span className={`combat-log-attack-total ${entry.success === false ? 'combat-log-attack-total--miss' : 'combat-log-attack-total--hit'}`}>
                    {entry.breakdown.total}
                  </span>
                </div>
                <div className="combat-log-attack-breakdown">
                  <RollRows breakdown={entry.breakdown} />
                  {entry.dc !== undefined && (
                    <div className="combat-log-attack-vs">
                      <span>{entry.success ? 'Success' : 'Failure'}</span>
                      <span>vs DC {entry.dc}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        }
        return (
          <div key={i} className="combat-log-entry">
            <span className="combat-log-time">
              {new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
            <span className="combat-log-text">{entry.text}</span>
          </div>
        );
      })}
    </>
  );
}
