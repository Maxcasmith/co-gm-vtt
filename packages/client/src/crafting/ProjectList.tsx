// A hero's projects (Character.projects): progress, and whether a craft still needs its supplies. Shown in the Crafting
// overlay (with Cancel) and the shop overlay's Crafting projects tab (with Buy supplies where this shop sells them).
import type { Character, Project, Trade } from 'shared';
import { coinText } from 'shared';
import { dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';

/** Supplies in coins ("5 sp", not "0.5 gp"), rounded to the copper as the shop charges them (api crafting suppliesCp). */
export const supplyCoins = (gp: number) => coinText(Math.max(1, Math.round(gp * 100)));

export function ProjectList({ character, shopTrades }: { character: Character; /** In a shop: Buy supplies for projects it sells supplies for. */ shopTrades?: readonly Trade[] }) {
  const all = character.projects ?? [];
  const projects = shopTrades ? all.filter(p => p.kind === 'craft' && !p.supplied && p.trades?.some(t => shopTrades.includes(t))) : all;
  return (
    <section className="craft-projects" aria-label="Projects">
      <p className="shop-col-title">{shopTrades ? 'Supplies for your projects' : 'Your projects'}</p>
      {projects.length === 0 && <p className="craft-empty">{shopTrades ? 'None of your projects need supplies from here.' : 'No projects yet.'}</p>}
      <ul className="craft-list">
        {projects.map(p => (
          <li key={p.id} className="craft-row">
            <span className="craft-name">{p.label}</span>
            <span className="craft-meta">{status(p)}</span>
            <progress className="rest-study-progress craft-progress" value={p.hoursDone} max={p.hoursNeeded} aria-label={`${p.label}: ${p.hoursDone} of ${p.hoursNeeded} hours`} />
            {shopTrades
              ? <Button size="sm" variant="ghost" onClick={() => dispatch('vtt:craft:supplies', { characterId: character.id, projectId: p.id })}>Buy supplies</Button>
              : <Button size="sm" variant="ghost" color="danger" onClick={() => {
                if (window.confirm(`Drop ${p.label}? Supplies bought and hours put in are lost.`)) dispatch('vtt:craft:cancel', { characterId: character.id, projectId: p.id });
              }}>Cancel</Button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function status(p: Project): string {
  const hours = `${p.hoursDone} / ${p.hoursNeeded}h`;
  if (p.kind === 'learn') return `Copying into your spellbook · ${hours}`;
  return p.supplied ? `Supplies bought · ${hours}` : `Needs supplies (${supplyCoins(p.costGp ?? 0)} at a ${p.trades?.join(' or ')}) · ${hours}`;
}
