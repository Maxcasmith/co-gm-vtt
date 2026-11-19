import type { GroupColor, Player } from 'shared';
import { dispatch } from './events.ts';
import { Button } from './components/Button/Button.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

interface Props {
  /** Every party member known from the lobby, not just who's currently connected — offline/AI-controlled members still get a card, dimmed. */
  roster: Player[];
  connected: Player[];
  aiControlled: Record<string, boolean>;
  portraitUrls: Record<string, string>;
  characterIds: Record<string, string>;
  self: Player;
  hp: Record<string, { current: number; max: number }>;
  /** This session's dead party members — skull over the portrait until they're revived or buried. */
  dead: Set<string>;
  /** Party members still on the after-rest choices overlay (RestChoicesOverlay) — an hourglass on their card. */
  waiting: Set<string>;
  selfTempHp?: number;
  onSelectMember: (characterId: string) => void;
  /** Your current Party Groups track — tints the groups button beside your portrait. */
  selfTrack?: GroupColor | undefined;
  /** The Party Groups control — omitted entirely for a solo party, which has nothing to split.
   * `enabled` is false outside a running session, when the button is shown but dead. */
  groups?: { enabled: boolean; onOpen: () => void } | undefined;
}

export default function PartyHud({ roster, connected, aiControlled, portraitUrls, characterIds, self, hp, dead, waiting, selfTempHp, onSelectMember, selfTrack, groups }: Props) {
  if (!roster.length) return null;

  const connectedSet = new Set(connected);
  const ordered = [...roster].sort((a, b) => (a === self ? -1 : b === self ? 1 : 0));

  return (
    <div className="party-hud">
      {ordered.map(name => {
        const stats = hp[name];
        const tempHp = name === self ? selfTempHp : undefined;
        const offline = name !== self && !connectedSet.has(name);
        const card = (
          <div
            key={name}
            className={[
              'party-hud-card',
              name === self && 'party-hud-card--self',
              name !== self && characterIds[name] && 'party-hud-card--member',
              offline && 'party-hud-card--offline',
              dead.has(name) && 'party-hud-card--dead',
            ].filter(Boolean).join(' ')}
            onClick={name === self
              ? () => dispatch('vtt:sheet:opened', { characterId: characterIds[self]! })
              : characterIds[name] ? () => onSelectMember(characterIds[name]!) : undefined}
          >
            <div className="party-hud-avatar">
              {portraitUrls[name]
                ? <img src={portraitUrls[name]} alt={name} onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                : null}
              {dead.has(name) && <span className="party-hud-skull" aria-label="Dead">💀</span>}
              {aiControlled[name] && <span className="party-hud-ai-pip" />}
              {waiting.has(name) && <Tooltip className="party-hud-waiting" text="Choosing after-rest options" aria-label="Choosing after-rest options">⏳</Tooltip>}
              {!!tempHp && tempHp > 0 && <span className="party-hud-temp-hp">+{tempHp}</span>}
            </div>
            {stats && stats.max > 0 && (
              <progress className="party-hud-hp" value={Math.max(0, Math.min(stats.current, stats.max))} max={stats.max} />
            )}
            <span className="party-hud-name">{name}</span>
          </div>
        );
        // Sibling of the card, not nested in it — the card itself is already clickable (opens the sheet).
        return name === self && groups ? (
          <div key={name} className="party-hud-self-row">
            {card}
            <Tooltip as={Button} text={groups.enabled ? 'Party groups' : 'Start the session to split or rejoin the party'}
              variant="outline"
              size="sm"
              className="party-hud-groups-btn"
              data-color={selfTrack}
              disabled={!groups.enabled}
              onClick={groups.onOpen}
              aria-label="Party groups"
            >⑂</Tooltip>
          </div>
        ) : card;
      })}
    </div>
  );
}
