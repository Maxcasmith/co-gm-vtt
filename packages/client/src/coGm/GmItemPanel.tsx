import type { ItemDesign } from 'shared';
import { POINT_CAP, RARITY_LEVEL, designPoints, rarityOf, readDesign } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { RarityMeter } from '../crafting/RarityMeter.tsx';

/** The GM builder's side (docs/CO-GM.md, chunk 3b): the item's points and rarity like a player's, with no price and no
 * cap — and a warning, never a stop, when it's past what suits the party (`partyLevel`, the highest there) or past
 * anything a player could make. */
export default function GmItemPanel({ design, partyLevel, busy, onSave }: { design: ItemDesign; partyLevel: number; busy: boolean; onSave: () => void }) {
  const points = designPoints(design);
  const rarity = rarityOf(points);
  const clean = readDesign(design);
  const warning = !rarity ? `Beyond Legendary: ${points} points, past the ${POINT_CAP} a player could ever make`
    : RARITY_LEVEL[rarity] > partyLevel ? `${rarity} items suit level ${RARITY_LEVEL[rarity]} and up; the party is level ${partyLevel}` : null;
  return (
    <aside className="mib-side" aria-label="Rarity">
      <RarityMeter points={points} over="Beyond Legendary" />
      {warning && <p className={`gm-item-warn ${rarity ? 'gm-item-warn--high' : 'gm-item-warn--over'}`} role="status">{warning}</p>}
      {clean && clean.parts.length < design.parts.length && <p className="craft-why">Parts not filled in are left out when it's saved.</p>}
      <Button disabled={!clean || busy} onClick={onSave}>Save</Button>
    </aside>
  );
}
