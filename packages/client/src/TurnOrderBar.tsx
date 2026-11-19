import { useState, useEffect } from 'react';
import type { TurnOrderEntry, EnemyStatBlock } from 'shared';
import { on } from './events.ts';
import { RollTooltip } from './RollBreakdown.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  campaignId: string;
  encounter: EnemyStatBlock[] | null;
  deadCreatureIds: Set<string>;
  /** The viewer's own character id: you still see your own card while you are Invisible. */
  selfId: string;
}

export default function TurnOrderBar({ campaignId, encounter, deadCreatureIds, selfId }: Props) {
  const [entries, setEntries]         = useState<TurnOrderEntry[]>([]);
  const [actorId, setActorId]         = useState<string | null>(null);
  const [newIds, setNewIds]           = useState<Set<string>>(new Set());
  const [concentrating, setConcentrating] = useState<Record<string, string>>({});
  // Who is Invisible: like the map, the tracker doesn't show them (only you see your own).
  const [invisible, setInvisible] = useState<Record<string, boolean>>({});

  useEffect(() => on('vtt:combat:invisible', ({ targetId, active }) => setInvisible(prev => ({ ...prev, [targetId]: active }))), []);

  useEffect(() => on('vtt:combat:state', ({ active }) => {
    if (!active) { setEntries([]); setActorId(null); setNewIds(new Set()); setConcentrating({}); }
  }), []);

  useEffect(() => on('vtt:combat:concentration', ({ targetId, spellName }) => {
    setConcentrating(prev => {
      if (spellName === null) {
        if (!(targetId in prev)) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      }
      return { ...prev, [targetId]: spellName };
    });
  }), []);

  useEffect(() => on('vtt:combat:initiative', ({ entry }) => {
    setEntries(prev => {
      const next = [...prev.filter(e => e.id !== entry.id), entry];
      return next.sort((a, b) => b.initiative - a.initiative);
    });
    setNewIds(prev => {
      const next = new Set(prev);
      next.add(entry.id);
      setTimeout(() => setNewIds(s => { const n = new Set(s); n.delete(entry.id); return n; }), 600);
      return next;
    });
  }), []);

  useEffect(() => on('vtt:combat:turn:order', ({ entries: all }) => {
    setEntries(all);
  }), []);

  useEffect(() => on('vtt:combat:turn', ({ actorId: id }) => setActorId(id)), []);

  const shown = entries.filter(e => e.id === selfId || !invisible[e.id]);
  if (!shown.length) return null;

  return (
    <div className="turn-order-bar">
      {shown.map(entry => {
        const isCurrent = entry.id === actorId;
        const isNew     = newIds.has(entry.id);
        const creaturePortraitSrc = entry.isPlayer ? undefined : encounter?.find(e => e.id === entry.id)?.portraitSrc;
        const portrait  = entry.isPlayer
          ? `${API}/api/campaigns/${campaignId}/party/${entry.id}/portrait`
          : creaturePortraitSrc ? `${API}${creaturePortraitSrc}` : null;
        const concentratingOn = concentrating[entry.id];
        const isDead = deadCreatureIds.has(entry.id);

        return (
          <div
            key={entry.id}
            className={`turn-order-card${isCurrent ? ' turn-order-card--active' : ''}${isNew ? ' turn-order-card--enter' : ''}${isDead ? ' turn-order-card--dead' : ''}`}
          >
            <div className="turn-order-avatar">
              {portrait
                ? <img src={portrait} alt={entry.name} className="turn-order-portrait" onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />
                : null
              }
              <span className="turn-order-initial">{entry.name[0]?.toUpperCase()}</span>
              {isDead && <span className="turn-order-skull">💀</span>}
              {concentratingOn && (
                <Tooltip as="span" text={`Concentrating: ${concentratingOn}`} className="turn-order-concentration">◈</Tooltip>
              )}
            </div>
            <span className="turn-order-name">{entry.name.split(' ')[0]}</span>
            <span className="turn-order-init">
              {entry.initiativeRoll
                ? <RollTooltip breakdown={entry.initiativeRoll} placement="below">{entry.initiative}</RollTooltip>
                : entry.initiative}
            </span>
          </div>
        );
      })}
    </div>
  );
}
