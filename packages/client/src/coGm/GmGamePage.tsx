import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { GM_SENDER, type ChatPayload, type ClientToServerEvents, type GmState } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { useAppMeta } from '../AppMetaContext.tsx';
import { setSessionRunning } from '../sessionControl.ts';
import GmBar from './GmBar.tsx';
import GmMap from './GmMap.tsx';
import GmCreatureSheet from './GmCreatureSheet.tsx';
import GmFightEnd from './GmFightEnd.tsx';
import StartFightPicker from './StartFightPicker.tsx';
import AwardXp, { type PartyMember } from './AwardXp.tsx';
import RequestCheck from './RequestCheck.tsx';
import GiveItem from './GiveItem.tsx';
import { useGmFight } from './useGmFight.ts';
import '../styles/co-gm.css';

const API = `http://${window.location.hostname}:3001`;

type Line = Pick<ChatPayload, 'text' | 'senderName' | 'timestamp'>;

/** /:campaignId/gm — the GM's seat in a co-GM game (docs/CO-GM.md). No character: the socket is the GM's, proven by
 * the login cookie (web) or by being the host machine (desktop), and hears everything the table says. */
export default function GmGamePage({ campaignId }: { campaignId: string }) {
  const { platform } = useAppMeta();
  const socketRef = useRef<Socket | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [state, setState] = useState<GmState | null>(null);
  const [sessionRunning, setRunning] = useState(false);
  const [refused, setRefused] = useState(false);
  const [party, setParty] = useState<PartyMember[]>([]);
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const { attach, ...fight } = useGmFight();

  useEffect(() => {
    void fetch(`${API}/api/campaigns/${campaignId}/party`).then(r => r.json()).then((chars: PartyMember[]) => setParty(chars.map(c => ({ id: c.id, name: c.name }))), () => {});
  }, [campaignId]);

  useEffect(() => {
    const socket = io(API, { auth: { campaignId, gm: true }, withCredentials: platform === 'web' }); // desktop's socket CORS is cookie-less (sessionControl.ts)
    socketRef.current = socket;
    const add = (line: Line) => setLines(l => [...l, line]);
    let retried = false;
    socket.on('chat:history', (history: Line[]) => setLines(history));
    socket.on('chat:message', (m: Line) => add(m));
    socket.on('session:recap', (m: { text: string; senderName: string }) => add({ ...m, timestamp: Date.now() }));
    // A player's check or save comes as its own event, not a chat line: the GM reads it here and says how it went.
    socket.on('roll:result', (r: { description: string }) => add({ text: r.description, senderName: 'Roll', timestamp: Date.now() }));
    socket.on('gm:state', (s: GmState) => setState(s));
    socket.on('session:state', (on: boolean) => setRunning(on));
    const detach = attach(socket);
    socket.on('connect_error', (err: Error) => {
      // A lapsed 15-minute login: refresh it once and sit down again.
      if (err.message === 'TOKEN_EXPIRED' && !retried) {
        retried = true;
        void fetch(`${API}/api/auth/refresh`, { method: 'POST', credentials: 'include' }).then(() => socket.connect(), () => setRefused(true));
        return;
      }
      // Only the server's own refusals (socketHandlers/index.ts) mean "not the GM"; a dropped connection (the API
      // restarting) is retried by socket.io on its own.
      if (err.message !== 'unauthorized' && err.message !== 'TOKEN_EXPIRED') return;
      setRefused(true);
    });
    return () => { detach(); socket.close(); };
  }, [campaignId, platform, attach]);

  const send = (event: keyof ClientToServerEvents, payload?: unknown) => {
    fight.clearRefusal();
    socketRef.current?.emit(event, payload as never);
  };
  /** A token clicked on the map is the target: a player's token is keyed by name there, their fighter by id. */
  const pick = (key: string) => {
    const entry = fight.order.find(e => e.id === key || (e.isPlayer && e.name === key));
    if (entry) setTarget({ id: entry.id, name: entry.name });
  };
  const turn = fight.inFight ? fight.turn : null;
  const block = turn ? fight.encounter?.find(e => e.id === turn.id) : undefined;

  if (refused) {
    return (
      <div className="gm-page">
        <p className="gm-refused">Only this game&apos;s GM can sit here: the account that made it, or the machine running it.</p>
        <Button variant="outline" navigate={`/${campaignId}/lobby`}>Back to the Lobby</Button>
      </div>
    );
  }

  return (
    <div className="gm-page">
      <header className="gm-header">
        <h1 className="gm-title">GM Seat</h1>
        <Button variant="outline" color="secondary" navigate={`/${campaignId}/lobby`}>&larr; Lobby</Button>
      </header>
      <div className="gm-body">
        <GmMap campaignId={campaignId} fight={fight} onPick={pick} />
        <aside className="gm-side">
          {fight.refusal && <p className="gm-refusal" role="alert">{fight.refusal}</p>}
          {fight.inFight ? (
            <>
              {turn && (
                <GmCreatureSheet
                  turn={turn} block={block} target={target}
                  onAttack={attack => target && send('gm:creature:attack', { id: turn.id, attack, targetId: target.id })}
                  onAction={actionId => target && send('gm:creature:action', { id: turn.id, actionId, targetId: target.id })}
                  onAuto={() => send('gm:creature:auto', { id: turn.id })}
                  onEnd={() => send('gm:turn:end')}
                />
              )}
              <GmFightEnd onEnd={how => send('gm:fight:end', { how })} />
            </>
          ) : (
            <StartFightPicker campaignId={campaignId} platform={platform} onStart={picks => send('gm:fight:start', { picks })} />
          )}
          <div className="gm-feed" aria-live="polite">
            {lines.length === 0 && <p className="gm-empty">Nothing said yet.</p>}
            {lines.map((l, i) => (
              <div key={`${l.timestamp}-${i}`} className={`gm-line ${l.senderName === GM_SENDER ? 'gm-line--gm' : ''}`}>
                <span className="gm-line-sender">{l.senderName}</span>
                <span className="gm-line-text">{l.text}</span>
              </div>
            ))}
          </div>
          <RequestCheck party={party} onRequest={req => send('gm:check', req)} />
          <GiveItem campaignId={campaignId} platform={platform} party={party} onGive={gift => send('gm:give', gift)} />
          <AwardXp party={party} onAward={(characterIds, amount) => send('gm:xp', { characterIds, amount })} />
        </aside>
      </div>
      <GmBar
        state={state}
        sessionRunning={sessionRunning}
        onTag={vdmTagged => send('gm:tag', { vdmTagged })}
        onSwitch={(group, on) => send('gm:ai', { group, on })}
        onSay={text => send('gm:say', { text })}
        onSession={running => void setSessionRunning(campaignId, running, platform)}
      />
    </div>
  );
}
