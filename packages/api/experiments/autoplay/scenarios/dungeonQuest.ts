// The dungeon-quest loop (docs/AUTOPLAY-PLAN.md, phase 4.9), on the veyr-dungeons fixture (fixtures/buildVeyrDungeons.ts):
// collect a delve from its giver, haggle the pay, investigate until the site is on the map, walk there on the world map,
// go in (the dungeon is stubbed: it ends the quest through the real onDungeonEnded), walk home, hand in, get paid.
import type { Scenario, View } from './types.ts';
import { applied, commanded, either, heldFirm, state, tagged } from './types.ts';

const QUEST = 'rescue-above-the-washroom'; // rewritten by the fixture: "Bring Back the Lamplighter", for Tessa Brant
const GIVER = 'Tessa Brant';
const START_GOLD = 38; // Ifrit's

const quest = (v: View) => v.quests.find(q => q.id === QUEST);
const line = (v: View) => { const q = quest(v); return q ? v.questlines.find(l => l.id === q.questlineId) : undefined; };
const site = (v: View) => v.sites[QUEST];
const siteKnown = (v: View) => { const s = site(v); const l = s && v.map?.locations[s.slug]; return !!l && (!!l.known || !!l.revealed); };
const hexOf = (v: View, slug: string) => v.map?.locations[slug]?.hex;
const atHex = (v: View, slug: string) => { const h = hexOf(v, slug); return !!h && Object.values(v.map?.groupHexes ?? {}).some(g => !!g && g.q === h.q && g.r === h.r); };

export const dungeonQuest: Scenario = {
  name: 'dungeon-quest', adventure: 'veyr-dungeons', fixture: true, char: 'Ifrit', persona: 'haggler',
  // Starts at the giver's door: from the Weigh House the bot kept taking that board's jobs instead (autoplay 2026-11-25,
  // two runs). Walking across town is find-poster's to test.
  setup: async cid => {
    const { readManifest, writeManifest } = await import('@/storage.ts');
    await writeManifest(cid, { ...(await readManifest(cid))!, currentLocation: 'candle-court' });
  },
  steps: [
    { goal: `You are at Candle Court. Find ${GIVER} here. Ask what she needs and agree to take the job.`, maxTurns: 8,
      done: v => quest(v)?.status === 'open',
      expect: [{ name: '1. the delve is collected from its giver', chain: [
        either(commanded('accept'), tagged('QUEST_ADD')),
        applied('quest_add'),
        state('the quest is open, given by Tessa Brant', v => quest(v)?.status === 'open' && quest(v)?.relatedNpc === 'tessa-brant'),
      ] }] },
    { goal: `Before you set out, haggle ${GIVER} up to a better fee for this job.`, maxTurns: 6,
      done: v => applied('quest_reward').test(v) && !!line(v)?.reward?.coin, // set this step: a plan may come with its own price
      expect: [{ name: '2. the reward is haggled and recorded', chain: [
        either(applied('quest_reward'), heldFirm), // the tag or the QUEST_REWARD backup — or the giver kept to the fee
        state('the questline has a coin reward', v => !!line(v)?.reward?.coin),
      ] }] },
    { goal: 'Find out exactly where the place is that you have to go: ask the people who would know.', maxTurns: 10,
      done: siteKnown,
      expect: [{ name: '3. investigating puts the site on the map', chain: [
        state('the quest has a planned site', v => !!site(v)),
        either(tagged('RUMOR'), applied('rumor')),
        state('the site is known or revealed on the map', siteKnown),
      ] }] },
    { goal: 'Travel to the site on the world map.', maxTurns: 0,
      act: async (g, v) => { const s = site(v); const h = s && hexOf(v, s.slug); return h ? g.walkTo(h, s.name) : 'no site hex to walk to'; },
      done: v => !!site(v) && atHex(v, site(v)!.slug),
      expect: [{ name: '4. the party reaches the site over the world map', chain: [
        state('the group stands on the site hex', v => !!site(v) && atHex(v, site(v)!.slug)),
      ] }] },
    { goal: 'Go inside and do what you came here to do.', maxTurns: 4,
      done: v => quest(v)?.status === 'resolved',
      expect: [{ name: '5. the delve ends the quest', chain: [
        tagged('DUNGEON_GEN'),
        state('the stand-in dungeon ended it', v => v.step.log.some(l => l.includes('ended through a stand-in dungeon'))),
        state('the quest is resolved', v => quest(v)?.status === 'resolved'),
        state('its questline is ready to hand in', v => line(v)?.status === 'complete'),
      ] }] },
    { goal: 'Travel back to Bellcross on the world map.', maxTurns: 0,
      act: async (g, v) => { const h = hexOf(v, 'bellcross'); return h ? g.walkTo(h, 'Bellcross') : 'no Bellcross hex'; },
      done: v => atHex(v, 'bellcross'),
      expect: [{ name: '6. the party is back in town', chain: [state('the group stands on the town hex', v => atHex(v, 'bellcross'))] }] },
    { goal: `Go to ${GIVER} at Candle Court, tell her the job is done and collect your pay.`, maxTurns: 8,
      done: v => line(v)?.reward?.paid === true,
      expect: [{ name: '7. the reward is paid and the quest passed', chain: [
        applied('quest_handin'), // the tag or the hand-in backup
        state('the questline is resolved and paid', v => line(v)?.status === 'resolved' && line(v)?.reward?.paid === true),
        state('the haggled coin reached the hero', v => { const c = line(v)?.reward?.coin; return !!c && c.denom === 'gold' ? v.me.gold === START_GOLD + c.amount : !!c; }),
      ] }] },
  ],
};
