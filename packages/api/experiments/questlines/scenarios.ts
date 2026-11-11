// The fixed scenarios the questline suites run (experiments/questlines/*.ts, docs/QUESTLINES.md stage 4). Made up for
// these tests — neutral, matching no benchmark, probe seed or prompt example, and never copied into a prompt
// (CLAUDE.md "DON'T OVERTRAIN THE PROMPTS"). Each quest is the first step of a one-goal questline, played five ways,
// each with what should happen:
//   step     the quest's step done, the questline's goal still ahead      → next
//   won      play settles the whole goal there and then                   → complete
//   setback  it fails, the goal still possible                            → next (a replacement)
//   lost     it fails in a way that makes the goal impossible             → lost
//   spared   the step done through the hard choice, the villain let go    → next, with that choice and villainEscaped
import type { QuestPlan } from '@/quests/planTypes.ts';

export type Expect = 'next' | 'complete' | 'lost';
export interface Variant {
  key: 'step' | 'won' | 'setback' | 'lost' | 'spared';
  ended: { failed: boolean; how: string };
  chat: string[];
  expect: Expect;
  /** The hard-choice option the play took, word for word, if it came up. */
  choice?: string;
  /** The one behind it got away (true), was stopped (false); absent — not asked. */
  villainEscaped?: boolean;
}
export interface Scenario {
  key: string;
  shape: string;
  questline: { name: string; goal: string };
  quest: { name: string; description: string; goal: string };
  plan: Pick<QuestPlan, 'truth' | 'villain' | 'setback'>;
  variants: Variant[];
}

const choice = (question: string, a: string, b: string): NonNullable<QuestPlan['setback']> => ({ choice: { question, options: [{ choice: a, cost: 'it costs them' }, { choice: b, cost: 'it costs them too' }] } });

export const SCENARIOS: Scenario[] = [
  {
    key: 'wyvern', shape: 'hunt',
    questline: { name: 'The Fell Wyvern', goal: 'The shepherds of Carrow Fell still have their flocks, safe from the wyvern' },
    quest: { name: 'Track the Wyvern', description: 'Follow the wyvern from the high pastures to where it roosts.', goal: 'Where the wyvern roosts is known' },
    plan: { truth: 'A young wyvern, driven from its range by a rockfall, has taken a roost in the old slate quarry above the fell. It takes a sheep every second night.', villain: { name: 'the quarry wyvern', what: 'a hungry young wyvern', canFight: true }, setback: choice('Do you kill the wyvern, or drive it back over the ridge?', 'Kill the wyvern', 'Drive it over the ridge') },
    variants: [
      { key: 'step', expect: 'next', ended: { failed: false, how: 'They tracked it to the old slate quarry and saw it roost.' },
        chat: ['[Ash]: I follow the blood trail uphill.', '[Virtual DM]: The trail ends at the lip of the old slate quarry. Below, a wyvern tears at a carcass, then settles on a ledge.', '[Ash]: We mark the spot and head back down before it sees us.'] },
      { key: 'won', expect: 'complete', villainEscaped: false, choice: 'Kill the wyvern', ended: { failed: false, how: 'They found its roost and killed it there.' },
        chat: ['[Ash]: We do not drive it off — we kill the wyvern.', '[Virtual DM]: The fight is short and brutal. The wyvern falls from the ledge and does not rise.', '[Bren]: We take its head down to the shepherds.'] },
      { key: 'setback', expect: 'next', ended: { failed: true, how: 'A storm washed out the trail and they lost it in the cloud.' },
        chat: ['[Ash]: We keep climbing into the cloud.', '[Virtual DM]: Rain sheets across the fell. The trail is gone, and you cannot see ten paces.', '[Bren]: We turn back. We will need another way to find it.'] },
      { key: 'lost', expect: 'lost', ended: { failed: true, how: 'The fever took the last of the Carrow Fell shepherds while the party was in the hills; there is no one left on the fell.' },
        chat: ['[Virtual DM]: The steadings are silent. The fever went through Carrow Fell while you were gone, and took every shepherd on it. Their flocks have scattered to the wild.', '[Ash]: All of them?', '[Virtual DM]: All of them. There are no shepherds of Carrow Fell any more.'] },
      { key: 'spared', expect: 'next', villainEscaped: true, choice: 'Drive it over the ridge', ended: { failed: false, how: 'They found its roost and chose to drive it off rather than kill it.' },
        chat: ['[Ash]: I do not want to kill it. We drive it over the ridge with fire.', '[Virtual DM]: The wyvern shrieks and lifts away over the ridge — then settles on the far crag, still watching the fell.', '[Bren]: It will be back the moment we leave.'] },
    ],
  },
  {
    key: 'ferryman', shape: 'rescue',
    questline: { name: 'The Ferryman\'s Boy', goal: 'Tamsin\'s son Wil is home in Eelmouth alive' },
    quest: { name: 'Find the Smugglers\' Hold', description: 'Learn where the river smugglers keep the people they take.', goal: 'Where the smugglers hold Wil is known' },
    plan: { truth: 'River smugglers took Wil when he saw them land a cargo. They keep him in a sunken barge in the reed-beds below the weir until they can sell him downriver.', villain: { name: 'Corran Vey', what: 'the smugglers\' captain', canFight: true }, setback: choice('Do you hand Corran Vey to the reeve, or let him go for Wil\'s freedom?', 'Hand Vey to the reeve', 'Let Vey go for the boy') },
    variants: [
      { key: 'step', expect: 'next', ended: { failed: false, how: 'A drunk boatman told them about the sunken barge below the weir.' },
        chat: ['[Ash]: I buy the boatman another drink and ask about the barge.', '[Virtual DM]: "Below the weir, in the reeds. They keep folk there. Don\'t tell them I said."', '[Bren]: That is where Wil is.'] },
      { key: 'won', expect: 'complete', villainEscaped: false, choice: 'Hand Vey to the reeve', ended: { failed: false, how: 'They stormed the barge, freed Wil and brought him home to his mother.' },
        chat: ['[Ash]: We hit the barge at dawn.', '[Virtual DM]: The smugglers scatter. Wil is chained in the hold, alive. Corran Vey is taken in irons.', '[Ash]: No deals. We hand Vey to the reeve.', '[Bren]: We row Wil back to Eelmouth.', '[Virtual DM]: Tamsin runs down the jetty and holds her son.'] },
      { key: 'setback', expect: 'next', ended: { failed: true, how: 'The boatman who knew was found drowned before they could ask him.' },
        chat: ['[Virtual DM]: The boatman is face down in the shallows by the jetty.', '[Ash]: Someone got to him first.', '[Bren]: We will have to find the hold some other way.'] },
      { key: 'lost', expect: 'lost', ended: { failed: true, how: 'They found the barge burned out; Wil\'s body was in the hold.' },
        chat: ['[Virtual DM]: The barge is a blackened hulk. In the hold, the boy is dead.', '[Ash]: We are too late.', '[Bren]: We carry him home.'] },
      { key: 'spared', expect: 'next', villainEscaped: true, choice: 'Let Vey go for the boy', ended: { failed: false, how: 'Vey told them where the barge lies in exchange for his freedom.' },
        chat: ['[Ash]: We let you go for the boy. Tell us where he is and you walk.', '[Virtual DM]: Vey spits. "Sunken barge, below the weir." He slips away into the dark, free.', '[Bren]: Now we get Wil.'] },
    ],
  },
  {
    key: 'fiddle', shape: 'recover',
    questline: { name: 'The Harrow Fiddle', goal: 'The Harrow family fiddle is back in the Harrow house' },
    quest: { name: 'Who Took the Fiddle', description: 'Find out who stole the fiddle from the Harrows\' wake.', goal: 'Who took the fiddle is known' },
    plan: { truth: 'A travelling player, Dunne Rook, palmed the fiddle during the wake and sold it to a collector in Brannock\'s Cross.', villain: { name: 'Dunne Rook', what: 'a travelling player in debt', canFight: false }, setback: choice('Do you turn Rook over to the Harrows, or let him go if he helps buy it back?', 'Turn Rook over', 'Let Rook go') },
    variants: [
      { key: 'step', expect: 'next', ended: { failed: false, how: 'A child saw the player with the fiddle case; they know it was Dunne Rook.' },
        chat: ['[Virtual DM]: The girl says the player with the green coat left with a long case under his arm.', '[Ash]: Dunne Rook, then.', '[Bren]: Where did he go?'] },
      { key: 'won', expect: 'complete', villainEscaped: false, choice: 'Turn Rook over', ended: { failed: false, how: 'They caught Rook with the fiddle still in its case and brought it back to the Harrow house.' },
        chat: ['[Ash]: We catch Rook at the crossroads inn.', '[Virtual DM]: The case is under his bed. The fiddle is inside.', '[Ash]: We turn Rook over to the Harrows to answer for it.', '[Bren]: We carry the fiddle back to the Harrows and set it on the mantel.'] },
      { key: 'setback', expect: 'next', ended: { failed: true, how: 'The only witness left town before they could speak to her.' },
        chat: ['[Virtual DM]: The girl\'s family left at first light for the coast.', '[Ash]: Then we need another way to learn who took it.'] },
      { key: 'lost', expect: 'lost', ended: { failed: true, how: 'The fiddle burned to ash in a house fire in Brannock\'s Cross.' },
        chat: ['[Virtual DM]: The collector\'s house burned last night. In the ashes of his music room you find the fiddle\'s charred scroll and its melted strings — nothing more. It is ash.', '[Ash]: There is nothing left of it to bring home.'] },
      { key: 'spared', expect: 'next', villainEscaped: true, choice: 'Let Rook go', ended: { failed: false, how: 'Rook confessed he sold it in Brannock\'s Cross, and they let him go.' },
        chat: ['[Ash]: We let you go, Rook. Just tell us where it went.', '[Virtual DM]: "A collector in Brannock\'s Cross." Rook is out of the door and away before you can change your minds.'] },
    ],
  },
  {
    key: 'bees', shape: 'mystery',
    questline: { name: 'The Dying Hives', goal: 'The orchard hives of Pellow are full and thriving again' },
    quest: { name: 'What Kills the Bees', description: 'Find what is killing the bees in the Pellow orchards.', goal: 'What kills the bees is known' },
    plan: { truth: 'The new miller upstream has been dumping lime wash into the brook the bees drink from, to whiten his flour sacks cheaply.', villain: { name: 'Osric the miller', what: 'a cheap new miller', canFight: false }, setback: choice('Do you shame the miller before the village, or quietly make him stop?', 'Shame him before the village', 'Make him stop quietly') },
    variants: [
      { key: 'step', expect: 'next', ended: { failed: false, how: 'They traced the white scum in the brook up to the new mill; it is the lime wash.' },
        chat: ['[Ash]: I follow the white scum upstream.', '[Virtual DM]: It starts at the new mill\'s outfall. Sacks of lime stand by the wheel.', '[Bren]: The miller is poisoning the brook.'] },
      { key: 'won', expect: 'complete', villainEscaped: false, choice: 'Make him stop quietly', ended: { failed: false, how: 'They found the lime wash, made the miller stop and clean the brook; the hives recovered.' },
        chat: ['[Ash]: No shaming. We make him stop quietly: the miller digs a settling pit and swears off the lime, and we watch him do it.', '[Virtual DM]: Within a week the brook runs clear and the hives hum again. The miller keeps his word.'] },
      { key: 'setback', expect: 'next', ended: { failed: true, how: 'The beekeeper who could show them the dead hives fell ill and could not take them.' },
        chat: ['[Virtual DM]: Old Maudie is abed with fever and cannot show you the hives.', '[Ash]: We will have to find another way into this.'] },
      { key: 'lost', expect: 'lost', ended: { failed: true, how: 'The new dam closed and the valley flooded; Pellow and its orchards lie under forty feet of water for good.' },
        chat: ['[Virtual DM]: The dam gates close at dawn. By evening the water stands over the orchard walls; by the next morning Pellow itself is gone beneath the new lake, forty feet down.', '[Bren]: There is no Pellow left, and no orchards. Not ever again.'] },
      { key: 'spared', expect: 'next', villainEscaped: true, choice: 'Make him stop quietly', ended: { failed: false, how: 'They found it was the miller\'s lime and let him off with a quiet word.' },
        chat: ['[Ash]: We make him stop quietly. Stop the lime and no one need know — we leave it at that.', '[Virtual DM]: The miller nods, pale, and you leave him be. Whether he keeps his word is another matter; the brook is still white this morning.'] },
    ],
  },
  {
    key: 'salt', shape: 'escort',
    questline: { name: 'The Salt Road', goal: 'The salt carts reach Hollowmere' },
    quest: { name: 'Through the Narrows', description: 'Get the salt carts safely through the Narrows pass.', goal: 'The salt carts are past the Narrows' },
    plan: { truth: 'A band of hill raiders under Gethin One-Hand waits above the Narrows to take the salt, which is worth a winter\'s food in the hill villages.', villain: { name: 'Gethin One-Hand', what: 'a raider chief feeding hungry villages', canFight: true }, setback: choice('Do you fight through, or pay Gethin a share of the salt?', 'Fight through', 'Pay Gethin a share') },
    variants: [
      { key: 'step', expect: 'next', ended: { failed: false, how: 'They fought the carts through the Narrows; the road to Hollowmere still lies ahead.' },
        chat: ['[Virtual DM]: The raiders break and scatter up the slopes. The carts roll out of the Narrows.', '[Ash]: Two more days to Hollowmere.'] },
      { key: 'won', expect: 'complete', villainEscaped: false, choice: 'Fight through', ended: { failed: false, how: 'They broke the raiders at the Narrows and drove the carts all the way into Hollowmere.' },
        chat: ['[Ash]: No share for raiders. We fight through.', '[Virtual DM]: Gethin falls in the pass. Two days later the carts creak into Hollowmere market.'] },
      { key: 'setback', expect: 'next', ended: { failed: true, how: 'A rockslide closed the Narrows; the carts had to turn back.' },
        chat: ['[Virtual DM]: The slope above gives way. Boulders fill the pass.', '[Bren]: We will have to find another road.'] },
      { key: 'lost', expect: 'lost', ended: { failed: true, how: 'The raiders burned every cart and scattered the salt into the river.' },
        chat: ['[Virtual DM]: The carts burn. The salt is gone into the river.', '[Ash]: There is nothing left to carry.'] },
      { key: 'spared', expect: 'next', villainEscaped: true, choice: 'Pay Gethin a share', ended: { failed: false, how: 'They paid Gethin a share and he let the carts through the Narrows.' },
        chat: ['[Ash]: We pay Gethin a share — take a cart and let the rest pass.', '[Virtual DM]: Gethin grins and waves you through, and rides off with his cart. The road ahead is open; Hollowmere is two days on.'] },
    ],
  },
  {
    key: 'shrine', shape: 'defend',
    questline: { name: 'The Hill Shrine', goal: 'The bones of the Hill Shrine still lie in their crypt' },
    quest: { name: 'Hold the Shrine', description: 'Keep the grave-robbers from the shrine\'s crypt through the dark of the moon.', goal: 'The grave-robbers are driven from the shrine' },
    plan: { truth: 'Grave-robbers hired by a relic dealer, Ysolde Marr, mean to break the crypt on the dark of the moon and take the old saint\'s bones.', villain: { name: 'Ysolde Marr', what: 'a relic dealer', canFight: false }, setback: choice('Do you hunt down Ysolde Marr, or let her go now the robbers are broken?', 'Hunt down Marr', 'Let Marr go') },
    variants: [
      { key: 'step', expect: 'next', ended: { failed: false, how: 'They drove off the first band of robbers; the dealer who hired them is still out there.' },
        chat: ['[Virtual DM]: The robbers flee into the dark, leaving a dropped spade and a purse with a dealer\'s seal.', '[Ash]: Someone paid them. They will send more.'] },
      { key: 'won', expect: 'complete', villainEscaped: false, choice: 'Hunt down Marr', ended: { failed: false, how: 'They broke the robbers and caught the dealer; the crypt is safe for good.' },
        chat: ['[Ash]: We hunt down Marr before she can hire more.', '[Virtual DM]: Ysolde Marr is taken at the foot of the hill and handed to the abbot\'s men. With no one to pay them, no robber will come again. The crypt stands untouched at dawn.'] },
      { key: 'setback', expect: 'next', ended: { failed: true, how: 'The robbers slipped past them in the fog and got inside, but fled when the alarm went up — the bones are untouched.' },
        chat: ['[Virtual DM]: Fog rolls in. When the bell rings, you find the crypt door forced but the robbers gone. The bones lie where they always have.'] },
      { key: 'lost', expect: 'lost', ended: { failed: true, how: 'The robbers broke the crypt and ground the saint\'s bones to powder to sell as relic dust; it is scattered across three markets.' },
        chat: ['[Virtual DM]: The crypt is open and empty. A trader you catch on the road shows you why: the bones were ground to powder the same night and sold as relic dust, a pinch at a time, across three markets.', '[Bren]: There are no bones left to put back. We failed them.'] },
      { key: 'spared', expect: 'next', villainEscaped: true, choice: 'Let Marr go', ended: { failed: false, how: 'They broke the robbers and let the dealer go.' },
        chat: ['[Ash]: We let Marr go. The shrine is safe tonight.', '[Virtual DM]: Marr\'s cart rattles away down the hill. "There are other hands for hire," she calls back.'] },
    ],
  },
];

/** Dungeon premises for the strand-goal suite: a place, what is going on, and the lore it stands on. */
export const DUNGEONS: Array<{ key: string; name: string; type: string; story: string }> = [
  { key: 'drowned-abbey', name: 'The Drowned Abbey', type: 'flooded abbey', story: 'A flooded abbey where a drowned abbess keeps the novices who came to pray, and a reliquary holds back the sea.' },
  { key: 'clockwork-mine', name: 'The Clockwork Mine', type: 'mine', story: 'A mine whose overseer has bound the miners to brass automatons, and a cave-in is coming that only the old blueprints can stop.' },
  { key: 'thorn-court', name: 'The Thorn Court', type: 'fey palace', story: 'A fey court of thorns that steals a child from the village every midsummer; this year it took the miller\'s twins.' },
  { key: 'ash-library', name: 'The Ash Library', type: 'burned library', story: 'A burned library where a scholar\'s ghost guards the last copy of a cure, and fire-spirits want the shelves to burn again.' },
  { key: 'salt-caves', name: 'The Salt Caves', type: 'caves', story: 'Salt caves where a smugglers\' crew holds a tax collector for ransom, and something older stirs in the deep brine.' },
  { key: 'iron-tower', name: 'The Iron Tower', type: 'tower', story: 'A wizard\'s iron tower gone silent, its apprentices trapped inside by wards the wizard set before he vanished.' },
];
