import { useState } from 'react';
import { titleOf, type GmWindowId } from './gmWindows.ts';

/** What a window is for, at its top: only the windows that need explaining — the first fix for a confusing window is
 * making it simpler (Max, 2026-12-12). A first line, then what to do there. */
export const GM_WINDOW_INFO: Partial<Record<GmWindowId, { lead: string; text: string }>> = {
  context: { lead: 'Context shows the tools of the window you picked last.', text: 'Pick a tab, and its tools, AI helpers and settings show here.' },
  town: { lead: 'Settlements are the towns, villages and cities of your world.', text: 'Draw streets and buildings, name the places in them, and put people in the houses. Pin a settlement on the World Map so the party can travel there.' },
  scenes: { lead: 'Scenes are the maps the party plays on.', text: "A scene can be a dungeon to explore or a battle map for a fight. Paint the floor and walls, then add props, lights, doors, traps, loot and stairs. Put a scene on the table from the Game window's Context, or tie one to a point of interest on the World Map." },
  catalog: { lead: 'Plot Hooks, Quests & Puzzles are the story ideas for your game.', text: 'Write them in your own words. The AI can pick from them when you tag it in.' },
  ai: { lead: 'AI is where you choose what the AI does in your game.', text: 'Turn a whole section on or off, or open it and pick the parts you want. A section you turn off keeps your picks.' },
  storyboards: { lead: 'Storyboards are the picture stories shown to players.', text: "The game's opening and each hero's story. Build one by hand, or let the AI draw it." },
};

const KEY = 'gm-info-hidden';
function readHidden(): string[] {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]; } catch { return []; }
}

/** A window's info box: hidden with its ✕ for good in this browser. */
export default function GmInfo({ id }: { id: GmWindowId }) {
  const [hidden, setHidden] = useState(() => readHidden().includes(id));
  const info = GM_WINDOW_INFO[id];
  if (hidden || !info) return null;
  const { lead, text } = info;
  const hide = () => {
    setHidden(true);
    try { localStorage.setItem(KEY, JSON.stringify([...new Set([...readHidden(), id])])); } catch { /* storage blocked: hidden for this visit */ }
  };
  return (
    <aside className="gm-info" aria-label={`About ${titleOf(id)}`}>
      <p><strong>{lead}</strong> {text}</p>
      <button type="button" className="gm-info-hide" aria-label="Hide this" onClick={hide}>✕</button>
    </aside>
  );
}
