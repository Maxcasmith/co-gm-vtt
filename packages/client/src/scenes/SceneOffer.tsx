import { useEffect, useState } from 'react';
import type { SceneOffer as Offer } from 'shared';
import { dispatch, on } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';

/** A co-GM scene waiting at the place my group is at (docs/CO-GM.md, chunk 4c): asked once when the group arrives,
 * then an Enter button for as long as it stays. Going in takes the whole group. Gone once the group is on the scene or
 * moves on. */
export default function SceneOffer() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => on('vtt:scene:offer', o => { setOffer(o); if (!o || o.arrived) setAsking(!!o); }), []);
  useEffect(() => on('vtt:dungeon:loaded', d => setOffer(o => (o && d.id === o.sceneId ? null : o))), []);
  if (!offer) return null;
  const enter = () => { dispatch('vtt:scene:enter', { sceneId: offer.sceneId }); setAsking(false); };

  if (!asking) return <Button variant="outline" className="scene-enter-btn" onClick={enter}>{`Enter ${offer.name}`}</Button>;
  return (
    <div className="rest-modal poll-modal" role="dialog" aria-label={offer.name}>
      <p className="rest-modal-desc">{`${offer.name} is here. Go in?`}</p>
      <div className="rest-footer">
        <Button onClick={enter}>Go In</Button>
        <Button variant="outline" color="secondary" onClick={() => setAsking(false)}>Not Now</Button>
      </div>
    </div>
  );
}
