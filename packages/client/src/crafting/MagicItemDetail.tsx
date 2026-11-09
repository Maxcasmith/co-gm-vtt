// A magic item built from parts, on the inventory's item page: what it does in plain words, its charges, whether it's
// working (held, worn, attuned), and a button for each power, spell and story power. A weapon or armour shows each rune
// set in it the same way (types/runes.ts) — attuning to it attunes to all of them. In a fight a power is aimed and cast
// like a spell, paid by its charges; out of one the DM plays it from the player's own line (api item:use spends the charge).
import type { Character, Item, ItemPart, Spell } from 'shared';
import { describeCharges, describePart, isRuneHolder, itemIdle, needsAttunement, powerSpell, runeItemOf, workingDesigns } from 'shared';
import { dispatch } from '../events.ts';
import { Button } from '../components/Button/Button.tsx';
import { castSpell, scrollBlocked, type CastContext } from '../characterSheet/spellCasting.ts';

export function MagicItemDetail({ item, character, castCtx, sessionActive, spellNamed }: {
  item: Item; character: Character; castCtx: CastContext; sessionActive: boolean; spellNamed: (name: string) => Spell | undefined;
}) {
  // What carries the magic: the item's own design, or each rune set in it.
  const holder = !item.design && isRuneHolder(item);
  const sources = item.design ? [item] : holder ? (item.runes ?? []).map(r => runeItemOf(r)) : [];
  if (!sources.length) return null;
  const attuned = (character.attuned ?? []).includes(item.id);
  const equipped = Object.values(character.equipment ?? {}).includes(item.id);
  const working = workingDesigns(character);
  /** Why this source isn't working, or null — a rune by its slot in the holder. */
  const idleOf = (src: Item, slot: number) => !holder ? itemIdle(character, src)
    : working.some(w => w.item.id === item.id && w.slot === slot) ? null : !equipped ? 'Not equipped' : 'Not attuned';
  const say = (text: string) => dispatch('vtt:chat:message-sent', { text, senderName: character.name, timestamp: Date.now() });

  function use(src: Item, part: ItemPart, index: number) {
    if (part.kind === 'narrative') {
      dispatch('vtt:item:use', { characterId: character.id, itemId: src.id, part: index });
      dispatch('vtt:sheet:closed', {});
      say(`I use my ${src.name} — ${part.text}`);
      return;
    }
    const spell = part.kind === 'power' ? powerSpell(src.name, part) : part.kind === 'castSpell' ? spellNamed(part.spell) : undefined;
    if (!spell) return;
    if (castCtx.combatActive) {
      castSpell(castCtx, spell, { itemCast: { itemId: src.id, part: index }, slotLevel: part.kind === 'castSpell' ? Math.max(spell.level, part.level) : 1 });
      return;
    }
    dispatch('vtt:item:use', { characterId: character.id, itemId: src.id, part: index });
    dispatch('vtt:sheet:closed', {});
    say(`I use my ${src.name}: ${part.kind === 'power' ? part.name : part.kind === 'castSpell' ? `casting ${part.spell}` : 'its power'}.`);
  }

  return (
    <div className="mid">
      {sources.map((src, slot) => {
        const d = src.design!; // sources all carry a design
        const idle = idleOf(src, slot);
        const charges = d.charges ? Math.min(d.charges.max, src.charges ?? d.charges.max) : undefined;
        return (
          <div key={src.id} className="mid-source">
            <p className="mid-status">
              {holder && <span className="mid-source-name">{src.name} · </span>}
              {idle ? <span className="mid-idle">{idle}</span> : <span className="mid-working">Working</span>}
              {charges !== undefined && <span className="mid-charges"> · {charges} / {d.charges!.max} charges</span>}
            </p>
            <ul className="mid-parts">
              {d.parts.map((p, i) => <li key={i}>{describePart(p, d)}</li>)}
              {describeCharges(d) && <li>{describeCharges(d)}</li>}
            </ul>
            <div className="sheet-inv-detail-actions">
              {d.parts.map((p, i) => {
                if (p.kind !== 'power' && p.kind !== 'castSpell' && p.kind !== 'narrative') return null;
                const cost = p.kind === 'narrative' ? 0 : p.cost;
                const spell = p.kind === 'power' ? powerSpell(src.name, p) : p.kind === 'castSpell' ? spellNamed(p.spell) : undefined;
                const blocked = !sessionActive || !!idle || (charges ?? 0) < cost || (p.kind !== 'narrative' && (!spell || (castCtx.combatActive && scrollBlocked(castCtx, spell))));
                const label = p.kind === 'power' ? p.name : p.kind === 'castSpell' ? p.spell : 'Use';
                return (
                  <Button key={i} variant="ghost" className={`sheet-spell-cast-btn${blocked ? ' sheet-spell-cast-btn--disabled' : ''}`} disabled={blocked} onClick={() => use(src, p, i)}>
                    {label}
                  </Button>
                );
              })}
            </div>
          </div>
        );
      })}
      {needsAttunement(item) && (
        <div className="sheet-inv-detail-actions">
          <Button variant="ghost" className="sheet-spell-cast-btn" disabled={castCtx.combatActive && !attuned}
            onClick={() => dispatch('vtt:item:attune', { characterId: character.id, itemId: item.id, attune: !attuned })}>
            {attuned ? 'End attunement' : 'Attune'}
          </Button>
        </div>
      )}
    </div>
  );
}
