// Food sellers: grocer. Shape and price tokens: see EstablishmentType (shared.ts). What it sells in play is the
// grocer trade's stock (shared rules/food.ts); these tables are the room around it.
import { table as t } from '@/establishments/roll.ts';
import type { EstablishmentType } from './shared.ts';
import { SHOP_VIBE, TRADE_TALK, TODAY, CURRENT_PROBLEM } from './tradeShared.ts';

export const FOOD_MORE: EstablishmentType[] = [
  {
    type: 'grocer',
    category: 'food',
    keywords: /grocer|greengrocer|provisioner|victualler|larder|pantry|food store|fruiterer/i,
    weight: 3,
    hours: [6, 18],
    busy: [-6, 1, 2, 1, -3, -6],
    vibe: SHOP_VIBE,
    tables: [
      t('Layout', '2d6', [
        [2, 2, 'A narrow passage between sacks stacked to head height'],
        [3, 4, 'Crates of produce out on the street, the counter just inside the door'],
        [5, 8, 'A long counter, bins of dry goods in front and hams hung behind'],
        [9, 10, 'A shop front with a cool cellar beneath, reached by a ladder'],
        [11, 11, 'Two rooms: fresh food at the front, travel stores at the back'],
        [12, 12, 'A covered yard of stalls under one owner, each a different line'],
      ]),
      t('On the counter', '2d8', [
        [2, 2, 'A wheel of cheese with a slice already cut for tasting'],
        [3, 4, 'Baskets of apples and onions, the bruised ones cheaper'],
        [5, 6, 'Twists of dried fruit wrapped in paper'],
        [7, 9, 'Bread from the baker down the road, a day old and half price'],
        [10, 11, 'Rations packed for the road in waxed cloth'],
        [12, 13, 'Salted meat in a barrel of brine'],
        [14, 15, 'Smoked fish strung up on a line'],
        [16, 16, 'Jars of honey and a comb still dripping on a plate'],
      ], 2),
      t('The keeper', '2d6', [
        [2, 2, 'Weighs everything twice and still doesn\'t trust the scale'],
        [3, 4, 'Knows every regular\'s order before they say it'],
        [5, 8, 'Brisk and polite, wrapping goods while still talking to the last customer'],
        [9, 10, 'Asks where you\'re headed and packs for the road without being asked'],
        [11, 11, 'Haggles for the joy of it, then throws in an apple'],
        [12, 12, 'Feeds the street\'s strays from the counter and nobody dares complain'],
      ]),
      t('Smell and sound', '2d6', [
        [2, 3, 'Brine and smoke'],
        [4, 6, 'Onions, earth and cut herbs'],
        [7, 9, 'Fresh bread and cheese rind'],
        [10, 11, 'Spice, and the creak of the scale'],
        [12, 12, 'Something going off in the cellar'],
      ]),
      t('Where it comes from', '2d6', [
        [2, 2, 'Nobody asks, and the prices are too good'],
        [3, 4, 'A cart in from the farms twice a week'],
        [5, 8, 'The market at dawn, bought before the crowds'],
        [9, 10, 'The keeper\'s own family plots outside the walls'],
        [11, 11, 'Barges and wagons from far off, dear but rare'],
        [12, 12, 'A standing contract with the garrison, the leftovers sold here'],
      ]),
      t('Credit', '2d6', [
        [2, 3, 'Coin only, counted twice'],
        [4, 6, 'A slate for neighbours, settled each week'],
        [7, 9, 'Barter taken for eggs, game or a day\'s work'],
        [10, 11, 'Credit to travellers who leave a name and a promise'],
        [12, 12, 'Anyone who\'s hungry eats, and pays when they can'],
      ]),
      TRADE_TALK,
      TODAY,
      CURRENT_PROBLEM,
    ],
  },
];
