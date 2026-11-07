// The builder's live readout: points filling the rarity bands up to the cap, what crafting it costs and takes, and every
// requirement ticked or crossed — so nobody prepares what they can't make.
import type { Character, ItemDesign } from 'shared';
import { POINT_CAP, RARITIES, RARITY_CRAFT, RARITY_POINTS, designChecklist, readDesign } from 'shared';
import { Button } from '../components/Button/Button.tsx';

const slug = (r: string) => r.toLowerCase().replace(/\s+/g, '-');

export function PointsPanel({ character, design, onPrepare }: { character: Character; design: ItemDesign; onPrepare: () => void }) {
  const { points, rarity, checks } = designChecklist(character, design);
  // Parts the server would drop (a dice string it can't read, an empty story): flagged here, not lost there.
  const clean = readDesign(design);
  const complete = !!clean && clean.parts.length === design.parts.length;
  const all = [...checks, { label: 'Every part filled in', ok: complete }];
  const ready = all.every(c => c.ok);
  return (
    <aside className="mib-side" aria-label="Rarity and requirements">
      <div className={`mib-rarity mib-rarity--${rarity ? slug(rarity) : 'over'}`}>
        <span className="mib-rarity-name">{rarity ?? 'Over the cap'}</span>
        <span className="mib-rarity-pts">{points} / {POINT_CAP}</span>
      </div>
      <div className="mib-bands" aria-hidden="true">
        {RARITIES.map((r, i) => {
          const lo = i ? RARITY_POINTS[RARITIES[i - 1]!] : 0;
          const span = RARITY_POINTS[r] - lo;
          return (
            <div key={r} className={`mib-band mib-band--${slug(r)}`} title={`${r}: up to ${RARITY_POINTS[r]} points`}>
              <progress className="mib-band-fill" value={Math.max(0, Math.min(span, points - lo))} max={span} />
              <span className="mib-band-label">{r}</span>
            </div>
          );
        })}
      </div>
      {rarity && (
        <dl className="mib-cost">
          <div><dt>Supplies</dt><dd>{RARITY_CRAFT[rarity].gp.toLocaleString()} gp</dd></div>
          <div><dt>Work</dt><dd>{RARITY_CRAFT[rarity].days} days</dd></div>
          <div><dt>Worth</dt><dd>{(RARITY_CRAFT[rarity].gp * 2).toLocaleString()} gp</dd></div>
        </dl>
      )}
      <p className="shop-col-title">To craft it</p>
      <ul className="mib-checks">
        {all.map(c => <li key={c.label} className={c.ok ? 'mib-check-ok' : 'mib-check-no'}><span aria-hidden="true">{c.ok ? '✓' : '✗'}</span> {c.label}</li>)}
      </ul>
      <Button disabled={!ready} onClick={onPrepare}>Prepare project</Button>
      {!ready && <p className="craft-why">Supplies are bought at a Mystic once it's prepared.</p>}
    </aside>
  );
}
