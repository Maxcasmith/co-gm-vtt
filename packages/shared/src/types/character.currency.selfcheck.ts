// Standalone check for the currency helpers — no test framework in this repo, so this is the one
// runnable check: `tsx src/types/character.currency.selfcheck.ts` from packages/shared.
// Asserts: adding to an empty/undefined denomination starts from 0, removing floors at 0 rather
// than going negative, and each of the 5 denominations is tracked independently.
import { addCurrency, removeCurrency, currencyAmount, payCoins, purseCp, type Character, type CurrencyDenomination } from './character.ts';

const char: Pick<Character, CurrencyDenomination> = {};

if (currencyAmount(char, 'gold') !== 0) throw new Error('an untouched denomination should read as 0');

const afterAdd = addCurrency(char, 'gold', 5);
if (afterAdd !== 5) throw new Error(`expected 5 after adding 5 to an empty gold pool, got ${afterAdd}`);

const withGold: Pick<Character, CurrencyDenomination> = { gold: afterAdd };
const afterRemove = removeCurrency(withGold, 'gold', 2);
if (afterRemove !== 3) throw new Error(`expected 3 after removing 2 from 5 gold, got ${afterRemove}`);

const overRemove = removeCurrency(withGold, 'gold', 100);
if (overRemove !== 0) throw new Error(`removing more than available should floor at 0, got ${overRemove}`);

// Denominations are independent — adding to one never touches another.
const multi: Pick<Character, CurrencyDenomination> = { gold: 10, silver: 20 };
if (addCurrency(multi, 'silver', 3) !== 23) throw new Error('adding to silver should not be affected by gold');
if (currencyAmount(multi, 'gold') !== 10) throw new Error('reading gold should not be affected by a silver add');
if (currencyAmount(multi, 'platinum') !== 0) throw new Error('an untouched platinum should read as 0, not leak from another denomination');

// Paying: small coins first, big ones kept, a broken coin's change in gold/silver/copper.
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
if (!same(payCoins({ gold: 2, silver: 7 }, 50), { platinum: 0, gold: 2, electrum: 0, silver: 2, bronze: 0 })) throw new Error('5 sp out of the silver');
if (!same(payCoins({ gold: 2 }, 50), { platinum: 0, gold: 1, electrum: 0, silver: 5, bronze: 0 })) throw new Error('a gold broken, change in silver');
if (!same(payCoins({ platinum: 1, bronze: 3 }, 1003), { platinum: 0, gold: 0, electrum: 0, silver: 0, bronze: 0 })) throw new Error('exact');
if (payCoins({ gold: 1 }, 101) !== null) throw new Error('short by a copper');
if (purseCp(payCoins({ platinum: 3, electrum: 3, silver: 9, bronze: 9 }, 1234)!) !== 3000 + 150 + 99 - 1234) throw new Error('value kept');

console.log('character.currency selfcheck: OK — starts at 0, adds/removes correctly, floors at 0, denominations independent.');

// Paying exact coins at a shop (coinsFor): the purse's own coins, exact when it can, else the fewest over.
{
  const { coinsFor, coinsText, changeCoins, addCoins, lessCoins, holdsCoins } = await import('./character.ts');
  const eq = (a: unknown, b: unknown, msg: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: ${JSON.stringify(a)}`); };
  // A 10 gp sword with 5 sp already put down: 9 gp 5 sp more, from the purse as it is.
  eq(coinsFor({ gold: 12, silver: 8 }, 950), { coins: { gold: 9, silver: 5 }, changeCp: 0 }, '9 gp 5 sp');
  // Only a platinum: it goes down, 4 gp 9 sp comes back — the 3 cp aren't spent for nothing.
  eq(coinsFor({ platinum: 1, bronze: 3 }, 510), { coins: { platinum: 1 }, changeCp: 490 }, 'one pp, change back');
  eq(coinsFor({ bronze: 500 }, 500), { coins: { bronze: 500 }, changeCp: 0 }, '500 cp stays 500 cp');
  eq(coinsFor({ gold: 5 }, 500), { coins: { gold: 5 }, changeCp: 0 }, '5 gp stays 5 gp');
  eq(coinsFor({ gold: 2, silver: 2 }, 150), { coins: { gold: 2 }, changeCp: 50 }, 'short in silver: a second gold, the silver kept');
  eq(coinsFor({ gold: 1 }, 101), null, 'short by a copper');
  eq(coinsFor({ gold: 1 }, 0), { coins: {}, changeCp: 0 }, 'nothing owed');
  eq(changeCoins(490), { gold: 4, silver: 9 }, 'change in gp/sp/cp');
  eq(coinsText({ platinum: 1, silver: 5 }), '1 pp 5 sp', 'text');
  eq(addCoins({ gold: 1 }, { gold: 2, bronze: 3 }), { gold: 3, bronze: 3 }, 'add');
  eq(lessCoins({ gold: 3 }, { gold: 5 }), {}, 'less, floored');
  if (!holdsCoins({ gold: 3 }, { gold: 3 }) || holdsCoins({ gold: 3 }, { platinum: 1 })) throw new Error('holds coin for coin');
  console.log('coinsFor selfcheck OK');
}
