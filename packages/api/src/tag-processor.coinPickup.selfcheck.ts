// Standalone check for coinPickup — `tsx src/tag-processor.coinPickup.selfcheck.ts` from packages/api.
// Asserts: coinage tagged as an item is recognized with its amount/denomination, copper maps to
// bronze, and coin-adjacent items (a ring, a purse) are left alone.
import { coinPickup } from './tag-processor.ts';

const cases: [string, ReturnType<typeof coinPickup>][] = [
  ['a few silver coins', { denom: 'silver', amount: 3 }],
  ['12 gold pieces', { denom: 'gold', amount: 12 }],
  ['a gold coin', { denom: 'gold', amount: 1 }],
  ['5 copper coins', { denom: 'bronze', amount: 5 }],
  ['Silver Coins', { denom: 'silver', amount: 3 }],
  ['12 gold pieces in a mouldering pouch', { denom: 'gold', amount: 12 }],
  ['a pouch of 7 silver coins', { denom: 'silver', amount: 7 }],
  ['a small pouch of gold coins', { denom: 'gold', amount: 3 }],
  ['30 copper pieces, loose', { denom: 'bronze', amount: 30 }],
  ['17 gold pieces tangled in the wrappings (gp)', { denom: 'gold', amount: 17 }],
  ['5 copper pieces (cp)', { denom: 'bronze', amount: 5 }],
  ['8 Silver Pieces (SP)', { denom: 'silver', amount: 8 }],
  ['a gold chain worth 50 gp', null],
  ['a gold chain (worth 50 gp)', null],
  ['17 Gold Pieces', { denom: 'gold', amount: 17 }],
  ['a gold ring', null],
  ['a gold coin pendant', null],
  ['silver coin purse', null],
  ['an ancient cursed coin', null],
];
for (const [name, want] of cases) {
  const got = coinPickup(name);
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`coinPickup("${name}") = ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
console.log('coinPickup selfcheck OK');
