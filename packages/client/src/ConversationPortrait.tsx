import { useEffect, useState } from 'react';
import type { GroupColor, HouseRules, NpcConversation } from 'shared';
import NpcPortrait from './NpcPortrait.tsx';
import { on } from './events.ts';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  /** The local player's group — another group's talk isn't shown. */
  track: GroupColor | undefined;
  rules: HouseRules;
  hidden: boolean;
}

// Who you're talking to, while you talk to them in exploration: the NPC's face on the campaign's background colour
// and frame (Game Settings). Only an NPC that wears a generated face (api npcFaces.ts) shows one.
export default function ConversationPortrait({ track, rules, hidden }: Props) {
  const [talk, setTalk] = useState<NpcConversation | null>(null);
  useEffect(() => on('vtt:npc:conversation', c => {
    if (!c.tracks || !track || c.tracks.includes(track)) setTalk(c.npc ? c : null);
  }), [track]);

  if (hidden || !talk?.npc || !talk.portraitSrc) return null;
  return (
    <figure className="conversation-portrait">
      <NpcPortrait size={384} bg={rules.npcPortraitBg} faceSrc={`${API}${talk.portraitSrc}`} frameId={rules.npcPortraitFrame} className="conversation-portrait-canvas" label={talk.npc} />
      <figcaption className="conversation-portrait-name">{talk.npc}</figcaption>
    </figure>
  );
}
