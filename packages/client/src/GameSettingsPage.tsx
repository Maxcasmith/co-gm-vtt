import { useEffect, useState } from 'react';
import type { AppConfig, CalendarSystem, HouseRules } from 'shared';
import { CALENDARS, DEFAULT_CALENDAR, DEFAULT_HOUSE_RULES, narratorVoiceOptions, narratorWorkflow } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { gameHeaders, rememberGamePassword } from './login.ts';
import './app.css';

interface Props { campaignId: string }

const API = `http://${window.location.hostname}:3001`;

export default function GameSettingsPage({ campaignId }: Props) {
  const [rules, setRules] = useState<HouseRules>(DEFAULT_HOUSE_RULES);
  const [calendarSystem, setCalendarSystem] = useState<CalendarSystem>(DEFAULT_CALENDAR);
  const [savedCalendar, setSavedCalendar] = useState<CalendarSystem>(DEFAULT_CALENDAR);
  // The current password is never sent here (only the admin can read it) — just whether one is set.
  const [hasPassword, setHasPassword] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [removePassword, setRemovePassword] = useState(false);
  const [themes, setThemes] = useState<{ theme: string; name: string }[]>([]);
  // The AI Workflows narrator (the global one) — null until loaded, or when no enabled workflow reads DM narration.
  const [narrator, setNarrator] = useState<{ options: string[] } | null>(null);

  useEffect(() => {
    fetch(`${API}/api/campaigns/${campaignId}`)
      .then(r => r.json())
      .then((c: { houseRules?: HouseRules; calendarSystem?: CalendarSystem }) => {
        setRules({ ...DEFAULT_HOUSE_RULES, ...c.houseRules });
        if (c.calendarSystem) { setCalendarSystem(c.calendarSystem); setSavedCalendar(c.calendarSystem); }
      })
      .catch(() => {});
    fetch(`${API}/api/campaigns/${campaignId}/game-password`)
      .then(r => r.json())
      .then((d: { hasPassword?: boolean }) => setHasPassword(!!d.hasPassword))
      .catch(() => {});
    fetch(`${API}/api/calendar-themes`)
      .then(r => r.json())
      .then(setThemes)
      .catch(() => {});
    fetch(`${API}/api/config`)
      .then(r => r.json())
      .then((c: AppConfig) => setNarrator(narratorWorkflow(c.workflows) ? { options: narratorVoiceOptions(c.workflows, c.customProviders) } : null))
      .catch(() => {});
  }, [campaignId]);

  async function handleApply() {
    // Sequential, not Promise.all — both PUTs read-modify-write the same world.json file;
    // firing them concurrently interleaves the two writes and corrupts it.
    await fetch(`${API}/api/campaigns/${campaignId}/house-rules`, {
      method: 'PUT',
      headers: gameHeaders(campaignId),
      body: JSON.stringify(rules),
    });
    // The calendar lives in the manifest, not world.json — and only moves when it's actually been changed.
    if (calendarSystem !== savedCalendar) {
      await fetch(`${API}/api/campaigns/${campaignId}/calendar`, {
        method: 'PUT',
        headers: gameHeaders(campaignId),
        body: JSON.stringify({ system: calendarSystem }),
      });
    }
    // Left blank = keep the current one.
    if (removePassword || newPassword) {
      await fetch(`${API}/api/campaigns/${campaignId}/game-password`, {
        method: 'PUT',
        headers: gameHeaders(campaignId),
        body: JSON.stringify({ gamePassword: removePassword ? '' : newPassword }),
      });
      // This tab keeps its access under the new password.
      rememberGamePassword(campaignId, removePassword ? '' : newPassword);
    }
    window.location.href = `/${campaignId}/lobby`;
  }

  return (
    <div className="home">
      <div className="home-atmosphere" aria-hidden="true" />
      <div className="page-panel game-settings-page">
        <div className="settings-sidebar-header">
          <Button variant="outline" color="secondary" navigate={`/${campaignId}/lobby`}>&larr; Back</Button>
          <h2 className="settings-title">Game Settings</h2>
        </div>

        <div className="settings-body">
          <section className="settings-section">
            <h3 className="settings-section-title">Game Password</h3>
            <label className="modal-label">
              {hasPassword ? 'New password' : 'Password'}
              <input
                className="modal-input"
                type="text"
                value={newPassword}
                disabled={removePassword}
                onChange={e => setNewPassword(e.target.value)}
                placeholder={hasPassword ? 'A password is set — leave blank to keep it' : 'No password — anyone can join'}
              />
            </label>
            {hasPassword && (
              <div className="settings-toggle-row">
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">Remove password</span>
                  <span className="settings-toggle-desc">
                    {removePassword ? 'On Apply the game opens — anyone can join.' : 'Off — the current password stays.'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  className={`settings-toggle ${removePassword ? 'settings-toggle--on' : ''}`}
                  onClick={() => setRemovePassword(r => !r)}
                  aria-pressed={removePassword}
                >
                  <span className="settings-toggle-thumb" />
                </Button>
              </div>
            )}
          </section>
          <section className="settings-section">
            <h3 className="settings-section-title">House Rules</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Perkins Crit</span>
                <span className="settings-toggle-desc">
                  {rules.perkinsCrit
                    ? "On a critical hit, the extra damage is the die's max value instead of a second roll."
                    : 'Off — a critical hit rolls the damage dice a second time, as normal.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.perkinsCrit ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, perkinsCrit: !r.perkinsCrit }))}
                aria-pressed={rules.perkinsCrit}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">No Attacks of Opportunity</span>
                <span className="settings-toggle-desc">
                  {rules.noAttacksOfOpportunity
                    ? 'Leaving a hostile creature’s reach never provokes an attack.'
                    : 'Off — leaving a hostile creature’s reach provokes an Opportunity Attack, as normal.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.noAttacksOfOpportunity ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, noAttacksOfOpportunity: !r.noAttacksOfOpportunity }))}
                aria-pressed={rules.noAttacksOfOpportunity}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Anyone Reads Scrolls</span>
                <span className="settings-toggle-desc">
                  {rules.anyoneReadsScrolls
                    ? 'Anyone can read any Spell Scroll. A spell above their slots still needs an Arcana check.'
                    : "Off — a Spell Scroll is readable only if its spell is on the reader's class list, as normal."}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.anyoneReadsScrolls ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, anyoneReadsScrolls: !r.anyoneReadsScrolls }))}
                aria-pressed={rules.anyoneReadsScrolls}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Level Up After a Long Rest</span>
                <span className="settings-toggle-desc">
                  {rules.levelUpOnlyAfterLongRest
                    ? 'XP earned since the last Long Rest waits for the next one before a character can level up.'
                    : 'Off — a character can level up as soon as the XP is there (never during combat).'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.levelUpOnlyAfterLongRest ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, levelUpOnlyAfterLongRest: !r.levelUpOnlyAfterLongRest }))}
                aria-pressed={rules.levelUpOnlyAfterLongRest}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Unrestricted Multiclassing</span>
                <span className="settings-toggle-desc">
                  {rules.freeMulticlass
                    ? 'A character can multiclass into any class, with no ability score requirement.'
                    : "Off — multiclassing needs 13 or more in the new class's primary ability, as normal."}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.freeMulticlass ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, freeMulticlass: !r.freeMulticlass }))}
                aria-pressed={rules.freeMulticlass}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Level Up HP</span>
                <span className="settings-toggle-desc">
                  How hit points are determined when a character levels up.
                </span>
              </div>
              <select
                className="settings-select"
                value={rules.levelUpHp}
                onChange={e =>
                  setRules(r => ({ ...r, levelUpHp: e.target.value as HouseRules['levelUpHp'] }))
                }
              >
                <option value="roll">Roll</option>
                <option value="average">Take Average</option>
                <option value="max">Take Maximum</option>
                <option value="min">Take Minimum</option>
              </select>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Attunement Limit</span>
                <span className="settings-toggle-desc">
                  {rules.attunementLimit === 'proficiency'
                    ? 'A character can attune to as many magic items as their Proficiency Bonus.'
                    : 'A character can attune to three magic items at once, as normal.'}
                </span>
              </div>
              <select
                className="settings-select"
                value={rules.attunementLimit}
                onChange={e => setRules(r => ({ ...r, attunementLimit: e.target.value as HouseRules['attunementLimit'] }))}
              >
                <option value="raw">RAW (3)</option>
                <option value="proficiency">Scale with proficiency</option>
              </select>
            </div>
          </section>
          <section className="settings-section">
            <h3 className="settings-section-title">Visuals</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Visual Effects</span>
                <span className="settings-toggle-desc">
                  {rules.vfx === 'cinematic'
                    ? 'Animated element effects — fire, ice, lightning and the rest — for spells and hits.'
                    : 'Simple 2D effects for attacks and hits.'}
                </span>
              </div>
              <select
                className="settings-select"
                value={rules.vfx}
                onChange={e => setRules(r => ({ ...r, vfx: e.target.value as HouseRules['vfx'] }))}
              >
                <option value="basic">Basic</option>
                <option value="cinematic">Cinematic</option>
              </select>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">3D Dice</span>
                <span className="settings-toggle-desc">
                  {rules.dice3d
                    ? 'Every player and party-member roll is thrown as 3D dice over the map.'
                    : 'Off — rolls show in the log only.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.dice3d ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, dice3d: !r.dice3d }))}
                aria-pressed={rules.dice3d}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
          </section>
          <section className="settings-section">
            <h3 className="settings-section-title">Audio</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label" id="combat-sfx-label">Combat Sound Effects</span>
                <span className="settings-toggle-desc" id="combat-sfx-description">Play sounds for attacks, spells, and combat outcomes for everyone in this campaign.</span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.combatSfx ? 'settings-toggle--on' : ''}`}
                aria-labelledby="combat-sfx-label"
                aria-describedby="combat-sfx-description"
                aria-pressed={rules.combatSfx}
                onClick={() => setRules(rules => ({ ...rules, combatSfx: !rules.combatSfx }))}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
          </section>
          {narrator && (
            <section className="settings-section">
              <h3 className="settings-section-title">Narrator</h3>
              <div className="settings-toggle-row">
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">Narrator Voice</span>
                  <span className="settings-toggle-desc">
                    {narrator.options.length
                      ? 'Who reads this game aloud. Global Narrator is the voice set in AI Workflows; NPCs still speak in their own voices.'
                      : 'The narrator in AI Workflows has no voice list to pick from (browser speech or a custom voice), so this game uses it as is.'}
                  </span>
                </div>
                <select
                  className="settings-select"
                  aria-label="Narrator voice"
                  value={rules.narratorVoice && narrator.options.includes(rules.narratorVoice) ? rules.narratorVoice : ''}
                  onChange={e => setRules(({ narratorVoice: _old, ...r }) => e.target.value ? { ...r, narratorVoice: e.target.value } : r)}
                >
                  <option value="">Global Narrator</option>
                  {narrator.options.map(v => <option key={v} value={v}>{v[0]!.toUpperCase() + v.slice(1)}</option>)}
                </select>
              </div>
            </section>
          )}
          <section className="settings-section">
            <h3 className="settings-section-title">Calendar</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Calendar System</span>
                <span className="settings-toggle-desc">Switching keeps today's season — the date is moved to the same point in the other calendar's year.</span>
              </div>
              <select
                className="settings-select"
                value={calendarSystem}
                onChange={e => setCalendarSystem(e.target.value as CalendarSystem)}
              >
                {(Object.keys(CALENDARS) as CalendarSystem[]).map(system => (
                  <option key={system} value={system}>{CALENDARS[system].name}{system === DEFAULT_CALENDAR ? ' (default)' : ''}</option>
                ))}
              </select>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Temperature</span>
                <span className="settings-toggle-desc">The unit the calendar shows the temperature in.</span>
              </div>
              <select
                className="settings-select"
                value={rules.temperatureUnit}
                onChange={e => setRules(r => ({ ...r, temperatureUnit: e.target.value as HouseRules['temperatureUnit'] }))}
              >
                <option value="C">Celsius (°C)</option>
                <option value="F">Fahrenheit (°F)</option>
              </select>
            </div>
          </section>
          <section className="settings-section">
            <h3 className="settings-section-title">Calendar Theme</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Theme</span>
                <span className="settings-toggle-desc">The artwork shown beside the calendar, one picture per month.</span>
              </div>
              <select
                className="settings-select"
                value={rules.calendarTheme ?? ''}
                onChange={e => setRules(({ calendarTheme: _t, ...r }) => (e.target.value ? { ...r, calendarTheme: e.target.value } : r))}
              >
                <option value="">None</option>
                {themes.map(t => <option key={t.theme} value={t.theme}>{t.name}</option>)}
              </select>
            </div>
          </section>
          <section className="settings-section">
            <h3 className="settings-section-title">Attribute Options</h3>
            {([
              ['diceRoll', 'Dice Roll', 'Roll 4d6, drop the lowest, six times.'],
              ['pointBuy', 'Point Buy', '27-point budget, standard 2024 cost table.'],
              ['standardArray', 'Standard Array', 'Assign the fixed array 15/14/13/12/10/8.'],
            ] as const).map(([key, label, desc]) => (
              <div className="settings-toggle-row" key={key}>
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">{label}</span>
                  <span className="settings-toggle-desc">{desc}</span>
                </div>
                <Button
                  variant="ghost"
                  className={`settings-toggle ${rules.attributeMethods[key] ? 'settings-toggle--on' : ''}`}
                  onClick={() => setRules(r => {
                    const enabledCount = Object.values(r.attributeMethods).filter(Boolean).length;
                    if (r.attributeMethods[key] && enabledCount <= 1) return r;
                    return { ...r, attributeMethods: { ...r.attributeMethods, [key]: !r.attributeMethods[key] } };
                  })}
                  aria-pressed={rules.attributeMethods[key]}
                >
                  <span className="settings-toggle-thumb" />
                </Button>
              </div>
            ))}
          </section>
          <section className="settings-section">
            <h3 className="settings-section-title">Reaction Sidebar</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Reaction Window</span>
                <span className="settings-toggle-desc">
                  How long (seconds) a reaction offer stays open before auto-declining.
                </span>
              </div>
              <input
                className="modal-input settings-number-input"
                type="number"
                min={1}
                max={120}
                value={rules.reactionTimeoutSecs}
                onChange={e => setRules(r => ({ ...r, reactionTimeoutSecs: Math.max(1, Number(e.target.value) || 1) }))}
              />
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Poll Window</span>
                <span className="settings-toggle-desc">
                  How long (seconds) a party poll stays open before it cancels. The rest vote waits for everyone.
                </span>
              </div>
              <input
                className="modal-input settings-number-input"
                type="number"
                min={10}
                max={600}
                value={rules.pollTimeoutSecs}
                onChange={e => setRules(r => ({ ...r, pollTimeoutSecs: Math.max(10, Number(e.target.value) || 10) }))}
              />
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Long Rest Food</span>
                <span className="settings-toggle-desc">
                  Food points each resting hero adds to a Long Rest's target. Short of it, nobody eats and everyone gains a level of Exhaustion.
                </span>
              </div>
              <input
                className="modal-input settings-number-input"
                type="number"
                min={0}
                max={200}
                value={rules.foodPerHead}
                onChange={e => setRules(r => ({ ...r, foodPerHead: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Show Condition Details</span>
                <span className="settings-toggle-desc">
                  Shows each reaction's roll/AC math (e.g. what an enemy rolled) by default, instead of just the prompt.
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.reactionShowDetailsByDefault ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, reactionShowDetailsByDefault: !r.reactionShowDetailsByDefault }))}
                aria-pressed={rules.reactionShowDetailsByDefault}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
          </section>
          <section className="settings-section">
            <h3 className="settings-section-title">Alert Initiative Swap</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Swap Timer</span>
                <span className="settings-toggle-desc">
                  {rules.alertSwapTimerEnabled
                    ? 'An Alert player who doesn’t answer in time keeps their Initiative, and combat starts.'
                    : 'Off — combat waits until every Alert player confirms or cancels.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${rules.alertSwapTimerEnabled ? 'settings-toggle--on' : ''}`}
                onClick={() => setRules(r => ({ ...r, alertSwapTimerEnabled: !r.alertSwapTimerEnabled }))}
                aria-pressed={rules.alertSwapTimerEnabled}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            {rules.alertSwapTimerEnabled && (
              <div className="settings-toggle-row">
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">Swap Window</span>
                  <span className="settings-toggle-desc">
                    How long (seconds) each Alert player has to swap Initiative. Separate from the Reaction Window.
                  </span>
                </div>
                <input
                  className="modal-input settings-number-input"
                  type="number"
                  min={1}
                  max={120}
                  value={rules.alertSwapTimeoutSecs}
                  onChange={e => setRules(r => ({ ...r, alertSwapTimeoutSecs: Math.max(1, Number(e.target.value) || 1) }))}
                />
              </div>
            )}
          </section>
        </div>

        <div className="settings-footer">
          <Button variant="outline" color="secondary" navigate={`/${campaignId}/lobby`}>Cancel</Button>
          <Button onClick={() => void handleApply()}>Apply</Button>
        </div>
      </div>
    </div>
  );
}
