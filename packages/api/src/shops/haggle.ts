// Haggling (Max, 2026-11-04): a proposal the shopkeeper loses on, put to them on a Charisma check. Past
// HAGGLE.maxGapPct they won't hear it; a fair one goes straight through; anything between rolls against haggleDc
// (shopValue.ts). A success makes the trade; a failure leaves a counter-offer on the table — the same trade with more
// coin from the player, more the worse the miss — and a failed threat ends haggling with them for the day. The roll
// runs between two shop writes, so a reaction prompt on it never holds the shop up.
import { HAGGLE, HAGGLE_SKILLS, addCoins, changeCoins, coinsFor, counterOfferCp, coinText, lessCoins, haggleDc, type HaggleSkill, type ShopProposal } from 'shared';
import { readNpcTemperament } from '@/storage.ts';
import { getStateEngine } from '@/state.ts';
import { postChat } from '@/partyGroups.ts';
import { runRoll } from '@/combat/runtime/rollPipeline.ts';
import { rollCheck } from '@/combat/runtime/rolls.ts';
import { fmtMod, keptDie, toSlug } from '@/combat/dice.ts';
import { relationshipWith } from '@/recruit.ts';
import { withShop } from './state.ts';
import { applyTrade, openShop, refreshViewers, weigh } from './trade.ts';

export async function haggle(cid: string, charId: string, p: ShopProposal, skill: HaggleSkill): Promise<string | null> {
  if (!HAGGLE_SKILLS.includes(skill)) return 'Not a way to haggle.';
  const at = await openShop(cid, charId);
  if (!at) return 'You are not in a shop.';
  const { place, keeper, char } = at;
  // Their temperament if anyone has read it (recruiting does); else an even-tempered shopkeeper. ponytail: no model call
  // to guess one here — a shopkeeper first met at the counter haggles at 0.5/0.5 until something else reads them.
  const [t, relationship] = await Promise.all([readNpcTemperament(cid, toSlug(keeper)), relationshipWith(cid, toSlug(keeper), char.name)]);
  const temper = { greed: t?.greed ?? 0.5, bargaining: t?.bargaining ?? 0.5, relationship };

  const ask = await withShop(cid, place, async rec => {
    const h = rec.haggle[char.name] ??= { retries: 0, locked: false };
    if (h.locked) return `${keeper} won't haggle with you again today.`;
    const w = weigh(place, rec, char, p);
    if (typeof w === 'string') return w;
    const gap = w.theirs - w.mine;
    const { dc } = haggleDc(gap, w.theirs, temper, h.retries);
    if (dc === null) {
      h.retries++;
      h.last = `${keeper} won't consider it — that's too far below what it's worth.`;
      await refreshViewers(cid, place, rec);
      return h.last;
    }
    if (dc === 0) {
      const refused = await applyTrade(cid, place, rec, charId, p, false);
      await refreshViewers(cid, place, rec);
      return refused;
    }
    return { dc, gap };
  });
  if (ask === null || typeof ask === 'string') return ask;

  const { breakdown } = await runRoll(cid, { rollerId: char.id, rollerName: char.name, kind: 'check', label: skill, skill, ability: 'cha', dcs: [ask.dc] },
    () => rollCheck(getStateEngine(cid), char.id, char.stats, char, char, 'cha', skill));
  const total = breakdown.total, failBy = ask.dc - total;
  const roll = `${skill} ${keptDie(breakdown)}${fmtMod(total - keptDie(breakdown))} = ${total} vs DC ${ask.dc}`;
  await postChat(cid, { text: `${char.name} haggles with ${keeper} (${roll}).`, senderName: 'System', timestamp: Date.now(), breakdown }, [char.name]);

  return withShop(cid, place, async rec => {
    const h = rec.haggle[char.name] ??= { retries: 0, locked: false };
    let refused: string | null = null;
    if (failBy <= 0) {
      refused = await applyTrade(cid, place, rec, charId, p, true);
      h.last = refused ?? `${keeper} agrees.`;
      delete h.counter;
    } else {
      h.retries++;
      if (skill === 'Intimidation') {
        h.locked = true;
        h.last = `${keeper} won't be pushed around, and won't haggle with you again today.`;
        delete h.counter;
      } else {
        const extra = counterOfferCp(ask.gap, failBy);
        // Their offer in your own coins, change back if they can't be made exact; none when you couldn't pay it anyway.
        const fill = coinsFor(lessCoins(char, p.giveCoins), extra);
        if (fill) h.counter = { ...p, giveCoins: addCoins(p.giveCoins, fill.coins), takeCoins: addCoins(p.takeCoins, changeCoins(fill.changeCp)) };
        else delete h.counter;
        h.last = `${keeper} won't take that, but would for ${coinText(extra)} more.`;
        if (h.retries >= HAGGLE.maxTries) {
          h.locked = true;
          h.last += ` That's their last word on it today.`;
        }
      }
    }
    await refreshViewers(cid, place, rec);
    return refused;
  });
}
