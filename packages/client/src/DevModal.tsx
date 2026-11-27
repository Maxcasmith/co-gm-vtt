import { useState } from 'react';
import type { GenreTone, Sky, SkyState } from 'shared';
import { GENRE_TONES, describeSky, formatClockTime, formatTemp } from 'shared';
import { setLightingEnabled, isLightingEnabled, setDarkvisionEnabled, isDarkvisionEnabled } from './canvas/lighting.ts';
import { togglePerfOverlay, isPerfOverlayEnabled } from './canvas/drawScene.ts';
import { setRegionTintsShown, isRegionTintsShown } from './worldMap/drawWorldMap.ts';
import { dispatch } from './events.ts';
import { Button } from './components/Button/Button.tsx';
import { DevPlanningFeed } from './DevPlanningFeed.tsx';
import { DevResolvePanel } from './DevResolvePanel.tsx';
import { DevXpPanel } from './DevXpPanel.tsx';
import { DevEventsPanel } from './DevEventsPanel.tsx';

/** Local previews of things normally set by the campaign or the clock — nothing is sent to the server.
 * Unset = live. */
export interface DevView {
  tone?: GenreTone | undefined;
  /** Hour of today, 0–24. */
  hour?: number | undefined;
  weather?: DevWeather | undefined;
  tempC?: number | undefined;
}

const DEV_WEATHER = ['clear', 'cloudy', 'fog', 'light-rain', 'heavy-rain', 'light-snow', 'heavy-snow'] as const;
export type DevWeather = (typeof DEV_WEATHER)[number];
const WEATHER_LABEL: Record<DevWeather, string> = {
  clear: 'Clear', cloudy: 'Overcast', fog: 'Fog', 'light-rain': 'Light rain', 'heavy-rain': 'Heavy rain', 'light-snow': 'Light snow', 'heavy-snow': 'Heavy snow',
};
/** A dev weather pick as skyWith's overrides. */
export function weatherSky(w: DevWeather): { state: SkyState; snow?: boolean } {
  if (w === 'light-rain' || w === 'heavy-rain') return { state: w === 'light-rain' ? 'light' : 'heavy', snow: false };
  if (w === 'light-snow' || w === 'heavy-snow') return { state: w === 'light-snow' ? 'light' : 'heavy', snow: true };
  return { state: w };
}
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1);

interface Props {
  open: boolean;
  campaignId: string;
  onClose: () => void;
  combatLogText: boolean;
  onCombatLogTextChange: (on: boolean) => void;
  forceEvents: boolean;
  onForceEventsChange: (on: boolean) => void;
  view: DevView;
  onViewChange: (view: DevView) => void;
  /** The campaign's own tone, shown on the Live option. */
  liveTone: GenreTone | undefined;
  /** The sky as shown (previews applied); null before the calendar arrives. */
  sky: Sky | null;
}

export default function DevModal({ open, campaignId, onClose, combatLogText, onCombatLogTextChange, forceEvents, onForceEventsChange, view, onViewChange, liveTone, sky }: Props) {
  const [lighting, setLighting] = useState(isLightingEnabled());
  const [darkvision, setDarkvision] = useState(isDarkvisionEnabled());
  const [perfOverlay, setPerfOverlay] = useState(isPerfOverlayEnabled());
  const [regionTints, setRegionTints] = useState(isRegionTintsShown());
  const [aiPasses, setAiPasses] = useState(false);

  if (!open) return null;

  const set = (patch: Partial<DevView>) => onViewChange({ ...view, ...patch });
  // One row of choices: Live (unset) then each value, the active one filled.
  function choices<T extends string>(current: T | undefined, values: readonly T[], label: (v: T) => string, pick: (v: T | undefined) => void, live: string) {
    return (
      <div className="dev-choices">
        <Button size="sm" variant={current === undefined ? 'fill' : 'outline'} color="secondary" onClick={() => pick(undefined)}>{live}</Button>
        {values.map(v => (
          <Button key={v} size="sm" variant={current === v ? 'fill' : 'outline'} color="secondary" onClick={() => pick(v)}>{label(v)}</Button>
        ))}
      </div>
    );
  }

  function toggleLighting() {
    const next = !lighting;
    setLighting(next);
    setLightingEnabled(next);
    dispatch('vtt:dev:redraw', {});
  }

  function toggleDarkvision() {
    const next = !darkvision;
    setDarkvision(next);
    setDarkvisionEnabled(next);
    dispatch('vtt:dev:redraw', {});
  }

  function toggleDrawData() {
    togglePerfOverlay();
    setPerfOverlay(isPerfOverlayEnabled());
    dispatch('vtt:dev:redraw', {});
  }

  function toggleRegionTints() {
    const next = !regionTints;
    setRegionTints(next);
    setRegionTintsShown(next);
    dispatch('vtt:dev:redraw', {});
  }

  return (
    <div className="journal-scrim" onClick={onClose}>
      <div className="journal-panel" onClick={e => e.stopPropagation()}>
        <div className="journal-header">
          <h2 className="journal-title">Dev Tools</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">Lighting</span>
            <span className="settings-toggle-desc">
              {lighting
                ? 'Dungeon illumination dims/desaturates the ground and tokens as normal.'
                : 'Map renders full-bright — illumination-based dimming/desaturation is bypassed.'}
            </span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${lighting ? 'settings-toggle--on' : ''}`}
            onClick={toggleLighting}
            aria-pressed={lighting}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">Darkvision</span>
            <span className="settings-toggle-desc">
              {darkvision
                ? 'Darkvision/blindsight/truesight/tremorsense render as normal in the dark.'
                : 'Sense tiers never activate — the character sees only what dungeon illumination allows.'}
            </span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${darkvision ? 'settings-toggle--on' : ''}`}
            onClick={toggleDarkvision}
            aria-pressed={darkvision}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">Live draw data</span>
            <span className="settings-toggle-desc">
              {perfOverlay
                ? 'Draws/sec, last draw time, and per-section timings are shown in the top-right corner.'
                : 'Perf overlay hidden.'}
            </span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${perfOverlay ? 'settings-toggle--on' : ''}`}
            onClick={toggleDrawData}
            aria-pressed={perfOverlay}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">Region tints</span>
            <span className="settings-toggle-desc">
              {regionTints
                ? 'Each region is tinted on the world map.'
                : 'Regions are untinted — the map shows what players see.'}
            </span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${regionTints ? 'settings-toggle--on' : ''}`}
            onClick={toggleRegionTints}
            aria-pressed={regionTints}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
        <div className="dev-section">
          <span className="settings-toggle-label">Map tone</span>
          <span className="settings-toggle-desc">The world map's palette. Only you see the preview.</span>
          {choices(view.tone, GENRE_TONES, capital, tone => set({ tone }), `Live (${capital(liveTone ?? 'standard')})`)}
        </div>
        <div className="dev-section">
          <span className="settings-toggle-label">Time of day</span>
          <span className="settings-toggle-desc">
            {view.hour === undefined ? 'Live clock.' : `Previewing ${formatClockTime(view.hour * 3600)} today — the sky, temperature and map light follow.`}
          </span>
          <div className="dev-slider-row">
            <input type="range" className="dev-slider" min={0} max={23.75} step={0.25} value={view.hour ?? 12} aria-label="Hour of day"
              onChange={e => set({ hour: Number(e.target.value) })} />
            <Button size="sm" variant={view.hour === undefined ? 'fill' : 'outline'} color="secondary" onClick={() => set({ hour: undefined })}>Live</Button>
          </div>
        </div>
        <div className="dev-section">
          <span className="settings-toggle-label">Weather</span>
          <span className="settings-toggle-desc">{sky ? `Showing: ${describeSky(sky, false)}${sky.vfx.length ? '' : ' (nothing drawn)'}.` : 'No calendar yet.'} Live rain turns to snow at 1°C or below.</span>
          {choices(view.weather, DEV_WEATHER, v => WEATHER_LABEL[v], weather => set({ weather }), 'Live')}
        </div>
        <div className="dev-section">
          <span className="settings-toggle-label">Temperature</span>
          <span className="settings-toggle-desc">{sky ? `Showing ${formatTemp(sky.tempC, 'C')} / ${formatTemp(sky.tempC, 'F')}.` : 'No calendar yet.'}</span>
          <div className="dev-slider-row">
            <input type="range" className="dev-slider" min={-20} max={40} step={1} value={Math.round(view.tempC ?? sky?.tempC ?? 15)} aria-label="Temperature in °C"
              onChange={e => set({ tempC: Number(e.target.value) })} />
            <Button size="sm" variant={view.tempC === undefined ? 'fill' : 'outline'} color="secondary" onClick={() => set({ tempC: undefined })}>Live</Button>
          </div>
        </div>
        <DevResolvePanel campaignId={campaignId} />
        <DevXpPanel campaignId={campaignId} />
        <DevEventsPanel campaignId={campaignId} />
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">Force travel events</span>
            <span className="settings-toggle-desc">
              {forceEvents
                ? 'Every trip stops on its first hex with a travel event, and every search has one.'
                : 'Travel events roll as normal (about one per 8 hours on the move).'}
            </span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${forceEvents ? 'settings-toggle--on' : ''}`}
            onClick={() => onForceEventsChange(!forceEvents)}
            aria-pressed={forceEvents}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">Combat log text</span>
            <span className="settings-toggle-desc">
              {combatLogText
                ? 'Plain-text lines (the white text) are added to the combat log.'
                : 'Plain-text lines are skipped — only the attack and spell cards are logged.'}
            </span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${combatLogText ? 'settings-toggle--on' : ''}`}
            onClick={() => onCombatLogTextChange(!combatLogText)}
            aria-pressed={combatLogText}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
        <div className="settings-toggle-row">
          <div className="settings-toggle-text">
            <span className="settings-toggle-label">Background AI passes</span>
            <span className="settings-toggle-desc">
              {aiPasses
                ? 'Live and recent Planning VDM passes (NPC memory, session triage) are listed below.'
                : 'Hidden — passes still run, they just aren\'t shown.'}
            </span>
          </div>
          <Button
            variant="ghost"
            className={`settings-toggle ${aiPasses ? 'settings-toggle--on' : ''}`}
            onClick={() => setAiPasses(on => !on)}
            aria-pressed={aiPasses}
          >
            <span className="settings-toggle-thumb" />
          </Button>
        </div>
        {aiPasses && <DevPlanningFeed campaignId={campaignId} />}
      </div>
    </div>
  );
}
