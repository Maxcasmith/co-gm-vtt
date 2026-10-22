// PROBE — the setback calls as boss generation makes them (dungeon/bossKit.ts composeSetbacks: concept, then commands
// per setback) over a pool of 50 mock bosses, on the local model, one call at a time. Tallies what tuning needs: calls
// usable first try, fallbacks, commands the mender had to drop, the spread of kinds / triggers / effects, words that
// repeat across bosses, and ideas promising what the engine can't run.   (from packages/api)
//   npx tsx experiments/boss-gen/setback-pool.ts   N=50 (first N)   DETAIL=1 (print every setback)
process.env.LLM_STUB = '1';
import type { EnemyStatBlock, Setback } from 'shared';
const { composeSetbacks, setbackConceptPrompt, readSetbackConcepts, SETBACK_ROLES } = await import('@/dungeon/bossKit.ts');
const { readCommands } = await import('@/combat/setbackCommands.ts');
const { setbackCount } = await import('@/combat/setback.ts');
const { ROLE_TEMPLATES } = await import('@/combat/ai/roleTemplates.ts');
const { parseLlmJson } = await import('@/utils/llmJson.ts');

const URL_ = (process.env.ADAPT_URL ?? 'http://192.168.0.118:8008').replace(/\/$/, '');
const post = async (content: string) => {
  const r = await fetch(`${URL_}/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: process.env.ADAPT_MODEL ?? 'openai/gpt-oss-20b', temperature: 0.7, max_tokens: 6000, reasoning_effort: process.env.EFFORT ?? 'low', messages: [{ role: 'user', content }] }) });
  return ((await r.json()) as { choices: { message?: { content?: string } }[] }).choices[0]?.message?.content ?? '';
};

// [name, type, size, cr, looks, who it is, attacks "Name:type"]
const POOL: [string, string, string, number, string, string, string][] = [
  ['Mother Gristle', 'Giant', 'Large', 5, 'A hunched troll matriarch, grey-green hide knotted with old scars.', 'Has eaten her own young to survive three famines; her flesh knits shut around anything left in it. Fears fire.', 'Gnawing Bite:Piercing, Bone Club:Bludgeoning'],
  ['The Tallyman', 'Construct', 'Medium', 6, 'A brass debt-collector, its chest a furnace of burning paper.', 'Built by a dead guild to collect what is owed; it counts every wound it takes and repays it.', 'Ledger Blade:Slashing, Brass Bolt:Piercing'],
  ['Saint Velka the Unburied', 'Undead', 'Medium', 7, 'A priestess in rotted vestments, a censer of grave-dust at her hip.', 'Refused to die until her congregation was saved; she keeps them, risen, in the pews.', 'Grave Touch:Necrotic, Chant of Rot:Necrotic'],
  ['Duneback', 'Monstrosity', 'Huge', 4, 'A sand-blasted wyrm with a hide like weathered stone.', 'Hunts by the tremor of footsteps and dives beneath the sand when wounded.', 'Grinding Maw:Piercing, Tail Lash:Bludgeoning'],
  ['Queen Nettlecap', 'Humanoid', 'Small', 3, 'A goblin archer in a crown of briars.', 'Rules a warren by fear; never fights in the open and whistles her warband in when cornered.', 'Barbed Arrow:Piercing, Thorn Knife:Slashing'],
  ['Ashwyn the Kiln-Mother', 'Elemental', 'Large', 8, 'A towering figure of cracked clay with fire behind every seam.', 'A potter\'s spirit that fired her children into statues to keep them forever.', 'Molten Grip:Fire, Shard Hurl:Piercing'],
  ['Brother Quill', 'Humanoid', 'Medium', 2, 'A thin monk with ink-black fingers and a stylus like a dagger.', 'A scribe who writes the names of those he will kill; the ink burns.', 'Stylus:Piercing, Inkspit:Acid'],
  ['The Hollow Stag', 'Fey', 'Large', 6, 'A white stag with no eyes, antlers hung with bells.', 'Lures hunters into the wood; every bell is a hunter it kept.', 'Antler Rake:Piercing, Bell Toll:Thunder'],
  ['Grandmother Weft', 'Fiend', 'Medium', 9, 'An old woman at a loom, her shadow many-legged.', 'A hag who weaves fates; the thread she cuts, dies.', 'Shears:Slashing, Fate Thread:Psychic'],
  ['Corporal Rusk', 'Humanoid', 'Medium', 1, 'A deserter in mismatched armour with a notched halberd.', 'Leads a gang of bandits from a burned watchtower; he never fights alone.', 'Halberd:Slashing, Shove:Bludgeoning'],
  ['The Brine Abbot', 'Aberration', 'Large', 10, 'A robed shape with a lamprey mouth and coral growing through its hands.', 'Drowned a coastal monastery and preaches to the drowned monks below.', 'Lamprey Kiss:Necrotic, Coral Fist:Bludgeoning'],
  ['Skarn Ironhide', 'Monstrosity', 'Large', 5, 'A rhino-backed beast plated in iron scales.', 'A war-beast bred for sieges; it does not stop once it charges.', 'Gore:Piercing, Trample:Bludgeoning'],
  ['Lady Vesca Morrow', 'Undead', 'Medium', 11, 'A noblewoman in mourning silk, her veil hiding a skull.', 'Poisoned her husband\'s family at a wedding feast and still hosts it every night.', 'Veil Lash:Necrotic, Poisoned Cup:Poison'],
  ['The Clockwork Choir', 'Construct', 'Large', 7, 'Seven brass singers fused at the spine.', 'Built to sing a king to sleep; it sings everyone to sleep now.', 'Brass Fist:Bludgeoning, Dirge:Thunder'],
  ['Ulgra the Bog-Wife', 'Plant', 'Large', 4, 'A woman of peat and roots with frogs in her hair.', 'The spirit of a drowned bog; she takes what wanders in and keeps it.', 'Root Lash:Bludgeoning, Peat Spit:Poison'],
  ['Captain Selwyn Hart', 'Humanoid', 'Medium', 6, 'A pirate captain with a brass hand and a coat of gull feathers.', 'Commands a ghost-crewed ship; his crew cannot die while he lives.', 'Cutlass:Slashing, Flintlock:Piercing'],
  ['The Ember Wyrmling Prince', 'Dragon', 'Medium', 5, 'A young red dragon, wings still too big for it.', 'Exiled from its mother\'s hoard, it rules a mining town by fear.', 'Bite:Piercing, Fire Breath:Fire'],
  ['Mistress Hollowell', 'Humanoid', 'Medium', 8, 'A schoolmistress with chalk-white skin and a cane of black wood.', 'Teaches children who never leave the schoolhouse; their lessons are her strength.', 'Cane:Bludgeoning, Rebuke:Psychic'],
  ['The Weeping Colossus', 'Construct', 'Gargantuan', 14, 'A stone giant of a statue, tears of molten bronze running down its face.', 'Carved to guard a city that fell; it still defends the ruins from everyone.', 'Stone Fist:Bludgeoning, Bronze Tears:Fire'],
  ['Nimbleshank', 'Fey', 'Small', 2, 'A grinning pixie with a needle-sword and moth wings.', 'Steals names; anyone it names cannot lie to it.', 'Needle:Piercing, Glitter Dust:Psychic'],
  ['The Gutter King', 'Beast', 'Large', 3, 'A rat as big as a horse, crowned with a bent tiara.', 'Rules the sewers; a thousand rats answer its squeal.', 'Bite:Piercing, Claw:Slashing'],
  ['Father Ossian', 'Celestial', 'Medium', 12, 'A fallen angel with burnt wings and a priest\'s collar.', 'Believes he is still serving heaven by purging a town of sinners.', 'Burning Mace:Radiant, Judgement:Radiant'],
  ['The Moth Widow', 'Monstrosity', 'Large', 6, 'A moth the size of a carriage, its wings patterned with faces.', 'Drinks the light from lanterns and the memories from sleepers.', 'Proboscis:Piercing, Wing Dust:Poison'],
  ['Hrolf Bonecaller', 'Humanoid', 'Medium', 7, 'A shaman draped in a cloak of finger bones.', 'Raises the dead of a battlefield to fight a war that ended a century ago.', 'Bone Staff:Bludgeoning, Grave Call:Necrotic'],
  ['The Salt Behemoth', 'Elemental', 'Huge', 11, 'A mountain of crystal salt with a heart of brine.', 'Rose from a dried sea; it dries out everything it touches.', 'Crystal Slam:Bludgeoning, Desiccate:Necrotic'],
  ['Vexis the Mirror-Thief', 'Aberration', 'Medium', 9, 'A shape made of broken mirror, reflecting the viewer wrong.', 'Steals faces and wears them; it was a vain prince once.', 'Shard Claw:Slashing, Reflection:Psychic'],
  ['Old Tarrow', 'Beast', 'Huge', 4, 'An ancient snapping turtle, moss growing on its shell.', 'Has slept in the river ford for three hundred years; it wakes angry.', 'Snap:Piercing, Shell Bash:Bludgeoning'],
  ['The Lantern Man', 'Undead', 'Medium', 3, 'A tall thin figure carrying a lantern of green flame.', 'Leads travellers off the marsh road and into the deep water.', 'Lantern Swing:Fire, Cold Hand:Cold'],
  ['General Sorrowmark', 'Undead', 'Large', 15, 'A death knight on foot, armour fused to bone.', 'Swore never to retreat; he never has, not even from death.', 'Greatsword:Slashing, Hellfire Orb:Fire'],
  ['Pip and Pallo', 'Humanoid', 'Small', 2, 'Two halfling twins sharing one oversized coat.', 'Con artists who fight as one; one distracts, one stabs.', 'Dagger:Piercing, Thrown Pan:Bludgeoning'],
  ['The Glass Serpent', 'Monstrosity', 'Huge', 8, 'A transparent snake with a stomach full of swallowed swords.', 'Swallows weapons and grows harder with every blade it eats.', 'Bite:Piercing, Constrict:Bludgeoning'],
  ['Archdruid Fenna', 'Humanoid', 'Medium', 10, 'An elf in a mantle of living ivy, antlers grown from her temples.', 'Has declared war on the logging town that burned her grove.', 'Thorn Whip:Piercing, Moonbeam:Radiant'],
  ['The Pit Champion', 'Giant', 'Large', 6, 'A one-eyed ogre in gladiator\'s chains, crowd-scars on its back.', 'Has won a hundred fights in the pit and fights best when the crowd roars.', 'Chain Flail:Bludgeoning, Headbutt:Bludgeoning'],
  ['Mirelda Sevenfold', 'Fiend', 'Medium', 13, 'A woman with seven shadows that move on their own.', 'Sold her soul seven times over; each buyer takes a piece of her.', 'Shadow Lash:Necrotic, Hellfire:Fire'],
  ['The Rust Hound', 'Construct', 'Medium', 3, 'A mechanical dog eaten through with rust, gears showing.', 'Guards a forgotten armoury and rusts every weapon it bites.', 'Bite:Piercing, Rust Breath:Acid'],
  ['Thessaly the Frost Bride', 'Fey', 'Medium', 9, 'A pale bride in a gown of hoarfrost, her veil snow.', 'Left at the altar in winter, she freezes every wedding in the valley.', 'Frozen Kiss:Cold, Icicle Lance:Piercing'],
  ['Magistrate Corlo', 'Humanoid', 'Medium', 4, 'A fat magistrate in red robes with a gavel of iron.', 'Rules a city by law and bribes; his guards would die for his gold.', 'Gavel:Bludgeoning, Sentence:Psychic'],
  ['The Thousand-Eyed Bloom', 'Plant', 'Huge', 12, 'A vast flower whose petals are lidded eyes.', 'Grows from a fallen star; everything that looks at it starts to root.', 'Vine Crush:Bludgeoning, Pollen Gaze:Poison'],
  ['Kaz the Rat-Catcher', 'Humanoid', 'Medium', 1, 'A gaunt man with a sack of live rats and a cudgel.', 'Sells rats to the rich and plague to the poor.', 'Cudgel:Bludgeoning, Rat Throw:Piercing'],
  ['The Storm Mare', 'Elemental', 'Large', 7, 'A horse of black cloud, lightning for a mane.', 'Born when a god\'s chariot crashed; it gallops to find the rider it lost.', 'Hoof:Bludgeoning, Lightning Mane:Lightning'],
  ['Abbess Ilsabet', 'Humanoid', 'Medium', 5, 'An abbess with stigmata that never stop bleeding.', 'Heals her sisters with her own blood, and has bled the village dry to do it.', 'Iron Rod:Bludgeoning, Blood Rite:Necrotic'],
  ['The Hungering Dark', 'Aberration', 'Large', 16, 'A shape of absolute black with stars caught in it.', 'Eats light; a lighthouse keeper fed it a town to stay safe.', 'Void Touch:Cold, Swallow:Necrotic'],
  ['Bristlebeard', 'Humanoid', 'Medium', 3, 'A dwarf berserker with a beard of wire and a forge-hammer.', 'Lost his clan to a cave-in and now kills anyone who digs in his mountain.', 'Forge Hammer:Bludgeoning, Spark Spit:Fire'],
  ['The Pale Shepherd', 'Undead', 'Medium', 6, 'A shepherd with a crook and a flock of skeletal sheep.', 'Died protecting his flock from wolves; now nothing gets near them.', 'Crook:Bludgeoning, Wolf Howl:Psychic'],
  ['Ixara of the Sands', 'Monstrosity', 'Large', 10, 'A sphinx with a cracked face and a lion\'s body.', 'Asks riddles no one has answered in a thousand years, and eats the wrong.', 'Claw:Slashing, Riddle:Psychic'],
  ['The Iron Abbot', 'Construct', 'Large', 9, 'A monk-shaped golem with a bell in its chest.', 'Built to keep an abbey silent; it kills whoever makes a sound.', 'Iron Palm:Bludgeoning, Bell Strike:Thunder'],
  ['Sister Wren', 'Humanoid', 'Small', 2, 'A gnome alchemist with goggles and bandoliers of vials.', 'Tests her potions on travellers; she wants a cure for her dying brother.', 'Dagger:Piercing, Acid Vial:Acid'],
  ['The Coral Tyrant', 'Beast', 'Gargantuan', 13, 'A crab the size of a keep, coral growing on its shell.', 'Has eaten the harbour\'s fishing fleet and now wants the town.', 'Claw:Bludgeoning, Crush:Bludgeoning'],
  ['Mordecai Vane', 'Humanoid', 'Medium', 8, 'A duellist in black with a rapier and a cruel smile.', 'Has never lost a duel; he poisons the ones he cannot win.', 'Rapier:Piercing, Poisoned Off-Hand:Poison'],
  ['The Last Lantern', 'Celestial', 'Medium', 17, 'A burning figure carrying the last light of a dead sun.', 'Keeps the light alive whatever it costs, and it has cost everything.', 'Sunblade:Radiant, Corona:Fire'],
];

const SIZE_HP: Record<string, number> = { Small: 0.8, Medium: 1, Large: 1.2, Huge: 1.4, Gargantuan: 1.6 };
const blockOf = ([name, creatureType, size, cr, appearance, , attacks]: (typeof POOL)[number]): EnemyStatBlock => ({
  id: name, name, creatureType, size, cr, appearance, isBoss: true, role: 'Boss', speed: 30, ac: 13 + Math.floor(cr / 3),
  hp: Math.round((15 + 15 * cr) * (SIZE_HP[size] ?? 1)), stats: { str: 14, dex: 12, con: 14, int: 10, wis: 12, cha: 12 }, multiattack: 2,
  attacks: attacks.split(', ').map(a => { const [n, t] = a.split(':'); return { name: n!, bonus: 4 + Math.floor(cr / 2), damage: '2d6+3', damageType: t! }; }),
} as EnemyStatBlock);

// What a concept promises that no command can do — moved, teleported, walls, sight, raising or killing outright.
const CANT = /\b(teleport\w*|push(es|ed)? (back|away)|knock(s|ed)? back|pulls? (them|the|nearby|all)|line of sight|invisib\w*|wall of|resurrect\w*|raises? (the |them|fallen)|instantly kills?|disarm\w*|swap\w*|burrow\w*|flies|fly|takes? flight)\b/i;
const FALLBACK_NAMES = new Set(SETBACK_ROLES.map(r => ROLE_TEMPLATES[r].setbackFallback!.name));
/** An idea that talks about the room's light or air — it should come out with a light, tint or air command. */
const ROOM_IDEA = /\b(dark\w*|light(s|ing)?|glow\w*|dim\w*|fog|smoke|mist|haze|steam|embers?|sparks?|motes?|spores?|gloom|shadows? (fill|swallow))\b/i;
const ROOM_KEYS = ['light', 'tint', 'air'];
const WORDS = /\b(mist|fog|cloud|smoke|storm|blood|shadow|flame|fire|frenzy|fury|rage|roar|wrath|vengeance|rebirth|reckoning)\b/gi;

const n = Number(process.env.N ?? POOL.length);
let conceptFirst = 0, conceptCalls = 0, cmdFirst = 0, cmdCalls = 0, dropped = 0, fellBack = 0, setbacksTotal = 0, cant = 0, roomIdeas = 0, roomMissed = 0, roomUninvited = 0;
const tally = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const kinds = new Map<string, number>(), whens = new Map<string, number>(), effects = new Map<string, number>(), words = new Map<string, number>();
const started = Date.now();
for (const entry of POOL.slice(0, n)) {
  const boss = blockOf(entry), lore = entry[5], count = setbackCount(boss.cr);
  let firstConcept = true, firstCmds = new Map<string, boolean>();
  const adapter = {
    complete: post,
    stream: async (prompt: string) => {
      const reply = await post(prompt);
      if (prompt.startsWith(setbackConceptPrompt(boss, lore, count).slice(0, 120)) || prompt.includes('You design its')) {
        conceptCalls++;
        if (firstConcept) { firstConcept = false; if (readSetbackConcepts(reply, count)) conceptFirst++; }
      } else if (prompt.includes('Turn this D&D boss setback')) {
        cmdCalls++;
        const key = prompt.match(/The setback — ([^:]+):/)?.[1] ?? '?';
        if (!firstCmds.has(key)) {
          firstCmds.set(key, true);
          let raw: unknown; try { raw = parseLlmJson(reply); } catch { raw = undefined; }
          const got = readCommands(raw);
          if (got.length) cmdFirst++;
          dropped += Math.max(0, (Array.isArray(raw) ? raw.length : 0) - got.length);
        }
      }
      return reply;
    },
  };
  const { templates, setbacks } = await composeSetbacks(boss, lore, count, adapter as never, () => {});
  for (const t of templates) tally(kinds, t);
  for (const s of setbacks as Setback[]) {
    setbacksTotal++;
    if (FALLBACK_NAMES.has(s.name)) fellBack++;
    if (CANT.test(s.idea)) cant++;
    const roomCmd = s.commands.some(c => ROOM_KEYS.some(k => k in c.effect));
    if (ROOM_IDEA.test(s.idea)) { roomIdeas++; if (!roomCmd) roomMissed++; } else if (roomCmd) roomUninvited++;
    for (const w of `${s.name} ${s.line}`.match(WORDS) ?? []) tally(words, w.toLowerCase());
    for (const c of s.commands) { tally(whens, c.when); for (const k of Object.keys(c.effect)) tally(effects, k); }
    if (process.env.DETAIL) console.log(`\n[${boss.name} | CR ${boss.cr} | ${templates.join('+')}] ${s.name} — ${s.line}\n  idea: ${s.idea}${CANT.test(s.idea) ? '  !! promises what it cannot' : ''}\n  ${JSON.stringify(s.commands)}`);
  }
}
const show = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
console.log(`\nBOSSES ${n}  SETBACKS ${setbacksTotal}  TIME ${Math.round((Date.now() - started) / 1000)}s`);
console.log(`CONCEPT first-try ${conceptFirst}/${n} (calls ${conceptCalls})`);
console.log(`COMMANDS first-try ${cmdFirst}/${setbacksTotal} (calls ${cmdCalls}), commands dropped by the mender ${dropped}`);
console.log(`FALLBACK ${fellBack}/${setbacksTotal}   PROMISES-WHAT-IT-CAN'T ${cant}/${setbacksTotal}`);
console.log(`ROOM ideas ${roomIdeas}, with no room command ${roomMissed}; room commands no idea asked for ${roomUninvited}`);
console.log(`KINDS ${show(kinds)}\nWHEN ${show(whens)}\nEFFECTS ${show(effects)}\nREPEATED WORDS ${show(words)}`);
process.exit(0);
