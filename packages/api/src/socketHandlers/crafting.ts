// Crafting projects (shared rules/crafting.ts): prepared anywhere from the Crafting overlay, their supplies bought in a
// shop of the right trade (the shop overlay's Crafting projects tab), the hours put in on rests and downtime. Every
// refusal comes back as a private System line naming what's missing.
import { randomUUID } from 'node:crypto';
import type { Character, Project, Recipe } from 'shared';
import { baseRecipes, craftBlocker, enabledSourceSet, recipeEnabled, craftProject, designBlocker, designProject, isArmor, isWeapon, payCoins, readDesign, scrollRecipe, study } from 'shared';
import { updateCharacter } from '../storage.ts';
import { applyEffects } from '../effects.ts';
import { io, playerSocketIds } from '../state.ts';
import { postChat } from '../partyGroups.ts';
import { findSpell } from '../routes/spells.ts';
import { openShop, refreshViewers } from '../shops/trade.ts';
import { withShop } from '../shops/state.ts';
import type { JoinContext } from './context.ts';
import { getConfig } from '../storageConfig.ts';

const BASE = new Map(baseRecipes().map(r => [r.id, r]));

/** A recipe by id — a scroll's names its spell. */
export function recipeFor(id: string, spell?: string): Recipe | undefined {
  if (!spell) return BASE.get(id);
  const s = findSpell(spell);
  return s ? scrollRecipe(s) : undefined;
}

/** What supplies cost in this shop: the recipe's gp, moved by its lifestyle like everything it sells. */
export const suppliesCp = (costGp: number, priceModPct: number) => Math.max(1, Math.round(costGp * 100 * (1 + priceModPct / 100)));

/**
 * Puts `hours` into one of a character's projects (rest or downtime — shared `study`) and hands over what that finishes: a
 * crafted item into the pack (a weapon or armour as its own item, everything else stacking), a copied spell into the
 * spellbook. Tells the player either way.
 */
export async function workOn(cid: string, char: Pick<Character, 'id' | 'name'>, projectId: string, hours: number, kind: 'short' | 'long' | 'downtime'): Promise<void> {
  let finished: Project | undefined;
  await updateCharacter(cid, char.id, fresh => {
    const { finished: done, ...next } = study(fresh, projectId, hours, kind);
    finished = done;
    return { ...fresh, ...next };
  });
  const item = finished?.kind === 'craft' ? finished.item : undefined;
  if (item) await applyEffects(cid, [{ type: 'inventory_add', player: char.name, items: [isWeapon(item) || isArmor(item) ? { ...item, id: randomUUID() } : item] }], [char.name]);
  const sid = playerSocketIds.get(char.id);
  if (sid) io.to(sid).emit('character:reward:update', { characterId: char.id });
  const done = finished?.kind === 'craft' ? `${char.name} finishes crafting ${finished.label}.` : finished?.spell ? `${finished.spell} is copied into ${char.name}'s spellbook.` : null;
  if (done) void postChat(cid, { text: done, senderName: 'System', timestamp: Date.now() }, [char.id]);
}

export function registerCraftingHandlers(ctx: JoinContext): void {
  const { socket, campaignId } = ctx;
  const tell = (text: string) => socket.emit('chat:message', { text, senderName: 'System', timestamp: Date.now() });
  const saved = (characterId: string) => socket.emit('character:reward:update', { characterId });

  socket.on('craft:prepare', ({ characterId, recipeId, spell, design: raw }: { characterId: string; recipeId?: string; spell?: string; design?: unknown }) => {
    if (characterId !== ctx.charId) return; // only your own character (the socket's bound identity)
    void (async () => {
      // A magic item from the builder: its design rebuilt and every requirement checked here, never the client's word.
      if (raw !== undefined) {
        const design = readDesign(raw);
        if (!design) { tell('That design has nothing to make.'); return; }
        let refusal: string | null = null;
        await updateCharacter(campaignId, characterId, c => {
          refusal = designBlocker(c, design);
          const project = refusal ? null : designProject(randomUUID(), design);
          return project ? { ...c, projects: [...(c.projects ?? []), project] } : c;
        });
        if (refusal) { tell(`Can't craft ${design.name}: ${refusal}`); return; }
        saved(characterId);
        tell(`${design.name} is prepared — buy its supplies at ${design.base.kind === 'potion' ? 'an Apothecary or Herbalist' : 'a Mystic'}.`);
        return;
      }
      if (!recipeId) return;
      const recipe = recipeFor(recipeId, spell);
      if (!recipe || !recipeEnabled(recipe, enabledSourceSet((await getConfig()).enabledSources))) { tell('No such recipe.'); return; }
      let refusal: string | null = null;
      await updateCharacter(campaignId, characterId, c => {
        refusal = craftBlocker(c, recipe);
        return refusal ? c : { ...c, projects: [...(c.projects ?? []), craftProject(randomUUID(), recipe)] };
      });
      if (refusal) { tell(refusal); return; }
      saved(characterId);
      tell(`${recipe.name} is prepared — buy its supplies at a ${recipe.trades.join(' or ')}.`);
    })();
  });

  socket.on('craft:cancel', ({ characterId, projectId }: { characterId: string; projectId: string }) => {
    if (characterId !== ctx.charId) return;
    void updateCharacter(campaignId, characterId, c => ({ ...c, projects: (c.projects ?? []).filter(p => p.id !== projectId) }))
      .then(() => saved(characterId));
  });

  // Supplies are paid to the shop: its purse takes the coin, as for anything it sells.
  socket.on('craft:supplies', ({ characterId, projectId }: { characterId: string; projectId: string }) => {
    if (characterId !== ctx.charId) return;
    void (async () => {
      const at = await openShop(campaignId, characterId);
      if (!at) { tell('You are not in a shop.'); return; }
      const refusal = await withShop(campaignId, at.place, async rec => {
        let why: string | null = 'No such project.';
        let paid = 0;
        await updateCharacter(campaignId, characterId, (c: Character) => {
          const p = (c.projects ?? []).find(x => x.id === projectId);
          if (!p || p.kind !== 'craft') return c;
          if (p.supplied) { why = `${p.label} already has its supplies.`; return c; }
          if (!p.trades?.some(t => at.place.trades.includes(t))) { why = `${at.place.name} doesn't sell supplies for ${p.label}.`; return c; }
          const cost = suppliesCp(p.costGp ?? 0, at.place.priceModPct);
          const purse = payCoins(c, cost);
          if (!purse) { why = `Not enough coin — supplies for ${p.label} cost ${(cost / 100).toLocaleString()} gp.`; return c; }
          why = null; paid = cost;
          return { ...c, ...purse, projects: (c.projects ?? []).map(x => (x.id === p.id ? { ...x, supplied: true } : x)) };
        });
        if (!why) rec.purseCp += paid;
        await refreshViewers(campaignId, at.place, rec);
        return why;
      });
      if (refusal) { tell(refusal); return; }
      saved(characterId);
    })();
  });
}
