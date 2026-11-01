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
