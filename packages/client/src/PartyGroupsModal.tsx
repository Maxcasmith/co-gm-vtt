import { useState, type DragEvent } from 'react';
import type { GroupColor, PartyGroups } from 'shared';
import { GROUP_COLORS, PERMANENT_GROUP_TRACKS, trackOf } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

const SELF_DRAG_TYPE = 'application/x-party-group-self';

interface Props {
  groups: PartyGroups;
  /** Where the viewer is standing (a dungeon id, or undefined for the open world) — tracks
   * anywhere else can't be joined, so their drop target and Join button are disabled. */
  myLocation?: string | undefined;
  /** Every party member, online or not — each gets a tile on whichever track they're on. */
  roster: string[];
  portraitUrls: Record<string, string>;
  self: string;
  /** Mid-fight, or outside a running session: the server rejects group changes, so the UI stops
   * offering them. `lockReason` says which, for the note under the lanes. */
  locked: boolean;
  lockReason?: string | undefined;
  onMove: (track: GroupColor) => void;
  onAddTrack: () => void;
  onRemoveTrack: (track: GroupColor) => void;
  onClose: () => void;
}

export default function PartyGroupsModal({ groups, roster, portraitUrls, self, locked, lockReason, myLocation, onMove, onAddTrack, onRemoveTrack, onClose }: Props) {
  const [dragOver, setDragOver] = useState<GroupColor | null>(null);
  // Same fallback RestModal uses — a missing portrait shows the initial, not a broken image.
  const [brokenPortraits, setBrokenPortraits] = useState<Set<string>>(new Set());
  const isSelfDrag = (e: DragEvent) => e.dataTransfer.types.includes(SELF_DRAG_TYPE);
  const selfTrack = trackOf(groups, self);

  return (
    <div className="groups-modal">
      <div className="rest-modal-header">
        <span className="rest-modal-title">Party Groups</span>
        <Button variant="outline" color="secondary" className="sheet-close rest-modal-close" onClick={onClose} aria-label="Close">×</Button>
      </div>

      <div className="groups-tracks">
        {groups.tracks.map(track => {
          const members = roster.filter(name => trackOf(groups, name) === track);
          const deletable = !PERMANENT_GROUP_TRACKS.includes(track);
          // A track belongs to the place its group is in — you can only switch within your own.
          const elsewhere = (groups.locations?.[track] ?? undefined) !== myLocation;
          const joinable = !locked && !elsewhere;
          return (
            <div
              key={track}
              data-color={track}
              className={`groups-track${dragOver === track ? ' groups-track--over' : ''}`}
              onDragOver={e => { if (joinable && isSelfDrag(e)) { e.preventDefault(); setDragOver(track); } }}
              onDragLeave={() => setDragOver(null)}
              onDrop={e => { e.preventDefault(); setDragOver(null); if (joinable && isSelfDrag(e) && track !== selfTrack) onMove(track); }}
            >
              <div className="groups-track-lane">
                {members.map(name => (
                  <Tooltip as="div" text={name}
                    key={name}
                    className={`groups-tile${name === self ? ' groups-tile--self' : ''}`}
                    draggable={name === self && !locked}
                    onDragStart={e => e.dataTransfer.setData(SELF_DRAG_TYPE, name)}
                  >
                    {portraitUrls[name] && !brokenPortraits.has(name)
                      ? <img src={portraitUrls[name]} alt={name} draggable={false} onError={() => setBrokenPortraits(prev => new Set(prev).add(name))} />
                      : <span className="groups-tile-initial">{name[0]?.toUpperCase()}</span>}
                  </Tooltip>
                ))}
              </div>
              {/* Keyboard-reachable alternative to dragging your own tile here. */}
              {track !== selfTrack && (
                <Tooltip as={Button} text={elsewhere ? 'That group is somewhere else — you can only join a group where you are' : undefined} variant="ghost" size="sm" className="groups-track-join" disabled={!joinable} onClick={() => onMove(track)} aria-label={`Join ${track} group`}
>
                  {elsewhere ? 'Elsewhere' : 'Join'}
                </Tooltip>
              )}
              {deletable && (
                <Button variant="ghost" size="sm" className="groups-track-delete" disabled={locked || members.length > 0} onClick={() => onRemoveTrack(track)} aria-label={`Delete ${track} group`}>
                  ×
                </Button>
              )}
            </div>
          );
        })}
      </div>

      <div className="rest-footer">
        <Button onClick={onAddTrack} disabled={locked || groups.tracks.length >= GROUP_COLORS.length}>New group</Button>
      </div>
      {locked && <p className="groups-locked">{lockReason ?? 'Groups are locked.'}</p>}
    </div>
  );
}
