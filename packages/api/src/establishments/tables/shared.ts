// Tables every establishment rolls on, the RAW price list, and the shape a building type's own tables take.
// Ordinal tables (lifestyle, condition, security, vibe) run worst → best or quiet → busy, so a bonus slides
// along them; the rest put the commonest result in the middle of the dice range.
import type { TownTier } from 'shared';
import { table as t, type Table } from '@/establishments/roll.ts';

export const LIFESTYLES = ['Squalid', 'Poor', 'Modest', 'Comfortable', 'Wealthy', 'Aristocratic'] as const;
export type Lifestyle = typeof LIFESTYLES[number];

/** Six bands of the day, ~4 hours each. A vibe is rolled per band (establishments/index.ts vibeAt). */
export const BANDS = ['small hours', 'dawn', 'morning', 'afternoon', 'evening', 'late night'] as const;
export type Band = typeof BANDS[number];
export const bandOf = (hour: number): Band =>
  hour < 5 ? 'small hours' : hour < 8 ? 'dawn' : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'late night';

export type Category = 'lodging' | 'trade' | 'food' | 'services' | 'civic' | 'industry' | 'homes';

export interface EstablishmentType {
  /** Stable id, stored as the place's **Kind**. */
  type: string;
  category: Category;
  /** Matches the words a player or world gen uses for it ("coaching inn", "the bakery"). */
  keywords: RegExp;
  /** How common it is among a town's buildings — weight for a building nobody named. Homes ~30, a jeweller ~1. */
  weight: number;
  /** Lifestyle clamp: a flophouse is never Wealthy, a manor never Poor. */
  lifestyle?: readonly [min: Lifestyle, max: Lifestyle];
  /** Hours it's open, [from, to) on a 24h clock; to < from wraps past midnight. Omitted = always (homes, inns). */
  hours?: readonly [number, number];
  /** Added to the vibe roll in each band (BANDS order): how busy it runs through the day. */
  busy: readonly [number, number, number, number, number, number];
  /** quiet → packed. Rolled per band with `busy` added. */
  vibe: Table;
  /** Everything else that makes it this place: rooms, wares, menu, decor, regulars… Rolled once, kept.
   * Prices in row text: `{5 sp}` is scaled by the place's PRICE_MOD; `{inn}` and `{meal}` become the RAW price
   * for its lifestyle (INN_STAY, MEAL). A price written plainly stays as written: RAW prices for SRD items (ale, a longsword,
   * a potion of healing), rewards, exchange rates. */
  tables: readonly Table[];
}

// ── RAW prices (2024 PHB / SRD 5.2.1, Equipment chapter) ─────────────────────
// Food, Drink, and Lodging; Lifestyle Expenses; Hirelings. Verified 2026-10-20 against the 2024 rules text.

export const INN_STAY: Record<Lifestyle, string> = { Squalid: '7 cp', Poor: '1 sp', Modest: '5 sp', Comfortable: '8 sp', Wealthy: '2 gp', Aristocratic: '4 gp' };
export const MEAL: Record<Lifestyle, string> = { Squalid: '1 cp', Poor: '2 cp', Modest: '1 sp', Comfortable: '2 sp', Wealthy: '3 sp', Aristocratic: '6 sp' };
export const LIFESTYLE_PER_DAY: Record<Lifestyle, string> = { Squalid: '1 sp', Poor: '2 sp', Modest: '1 gp', Comfortable: '2 gp', Wealthy: '4 gp', Aristocratic: '10 gp' };
export const RAW_FARE = { ale: '4 cp a mug', bread: '2 cp a loaf', cheese: '1 sp a wedge', commonWine: '2 sp a bottle', fineWine: '10 gp a bottle' };
export const HIRELINGS = { skilled: '2 gp a day', untrained: '2 sp a day', messenger: '2 cp a mile' };

/** Everything not on a RAW table — goods, services, house prices — is scaled by the place's lifestyle (Max's table,
 * extended down to Poor and Squalid). */
export const PRICE_MOD: Record<Lifestyle, number> = { Squalid: -50, Poor: -25, Modest: 0, Comfortable: 25, Wealthy: 50, Aristocratic: 100 };

/** Bonus to the lifestyle roll by town size. */
export const TIER_BONUS: Record<TownTier, number> = { town: 0, city: 1, capital: 2 };

// ── Shared tables ────────────────────────────────────────────────────────────

/** 2d6 + TIER_BONUS. Modest is the middle (5–8, ~56%). */
export const LIFESTYLE = t('Lifestyle', '2d6', [
  [2, 2, 'Squalid'],
  [3, 4, 'Poor'],
  [5, 8, 'Modest'],
  [9, 10, 'Comfortable'],
  [11, 11, 'Wealthy'],
  [12, 12, 'Aristocratic'],
]);

export const OWNERSHIP = t('Ownership', '2d6', [
  [2, 3, 'Franchise — one of a chain, chartered by a guild or a merchant house in another town; the manager answers to them'],
  [4, 6, 'Small business — the owner and a few hired hands'],
  [7, 10, 'Mom & pop — run by a family, children underfoot, the business passed down or about to be'],
  [11, 12, 'Nonprofit — kept by a temple, a charity or a guild for its members; money is not the point'],
]);

export const SIZE = t('Size', '2d6', [
  [2, 3, 'Cramped — a single room, the counter a step from the door'],
  [4, 5, 'Narrow — one room deep, a back room behind a curtain'],
  [6, 8, 'One storey of a few rooms, living quarters at the back'],
  [9, 10, 'Two storeys, the family or the owner upstairs'],
  [11, 11, 'Three storeys, leaning over the street'],
  [12, 12, 'Sprawling — several buildings round a yard'],
]);

export const AGE = t('Age', '2d6', [
  [2, 2, 'Brand new — the timbers still pale, the paint still tacky'],
  [3, 4, 'Recent — built within the last ten years'],
  [5, 9, 'A generation or two old'],
  [10, 11, 'As old as the town, rebuilt more than once'],
  [12, 12, 'Older than the town — its cellar walls belong to something that stood here first'],
]);

/** 2d6 + the lifestyle's place on LIFESTYLES minus 2 (Squalid −2 … Aristocratic +3). */
export const CONDITION = t('Condition', '2d6', [
  [2, 3, 'Falling apart — sagging roof, a shuttered window that no longer shuts'],
  [4, 5, 'Shabby — peeling paint, a patched door, a smell of damp'],
  [6, 8, 'Worn but sound'],
  [9, 10, 'Well kept — swept step, fresh limewash'],
  [11, 12, 'Immaculate — polished brass, new glass, not a thing out of place'],
]);

export const MATERIAL = t('Built of', '2d6', [
  [2, 2, 'Reused stone from an older ruin, carvings upside down in the walls'],
  [3, 3, 'Turf and fieldstone'],
  [4, 5, 'Wattle and daub under thatch'],
  [6, 8, 'Timber frame, limewashed plaster, a slate or shingle roof'],
  [9, 10, 'Dressed stone below, timber above'],
  [11, 11, 'Brick, the local clay showing red or yellow'],
  [12, 12, 'All dressed stone with a lead-sheathed roof'],
]);

export const EXTERIOR = t('Out front', '2d8', [
  [2, 2, 'A mounting block worn into a bowl'],
  [3, 3, 'A rain barrel and a sleeping dog'],
  [4, 4, 'Window boxes of herbs'],
  [5, 5, 'A bench where the old men sit'],
  [6, 6, 'Handbills pasted over handbills on the wall'],
  [7, 7, 'A boot scraper and a mat'],
  [8, 9, 'A lantern on a bracket over the door'],
  [10, 10, 'Shutters that fold down into a counter'],
  [11, 11, 'A painted warning about pickpockets'],
  [12, 12, 'Hitching rail, a horse or two tied up'],
  [13, 13, 'Chalked prices on a slate by the door'],
  [14, 14, 'A carved figure over the lintel, its face worn smooth'],
  [15, 15, 'Scorch marks up one wall from an old fire'],
  [16, 16, 'A bricked-up second door'],
]);

export const SIGN = t('Sign', '2d6', [
  [2, 2, 'No sign at all — everyone just knows'],
  [3, 4, 'A name burned into a plank'],
  [5, 6, 'A painted board with the trade\'s picture, for those who can\'t read'],
  [7, 8, 'A hanging sign on an iron bracket, creaking in the wind'],
  [9, 10, 'An object of the trade hung up as a sign — a boot, a key, a loaf, a sheaf'],
  [11, 11, 'A gilded sign, recently repainted at some expense'],
  [12, 12, 'A sign with someone else\'s name on it — the last owner\'s, never changed'],
]);

/** SRD 2024 species. Human is the middle. */
export const OWNER_SPECIES = t('Owner species', '2d8', [
  [2, 2, 'Goliath'],
  [3, 3, 'Dragonborn'],
  [4, 4, 'Tiefling'],
  [5, 5, 'Orc'],
  [6, 6, 'Elf'],
  [7, 11, 'Human'],
  [12, 13, 'Halfling'],
  [14, 14, 'Dwarf'],
  [15, 15, 'Gnome'],
  [16, 16, 'Of mixed parentage, the features of both'],
]);

export const OWNER_AGE = t('Owner age', '2d6', [
  [2, 2, 'Barely grown — inherited it early'],
  [3, 4, 'Young, still proving themselves'],
  [5, 8, 'Middle-aged'],
  [9, 11, 'Old, slowing down'],
  [12, 12, 'Ancient for their kind'],
]);

/** 3d6 — personality. The plain, workaday ones sit in the middle. */
export const OWNER_MANNER = t('Owner manner', '3d6', [
  [3, 3, 'Paranoid — watches every hand'],
  [4, 4, 'Theatrical — every sale a performance'],
  [5, 5, 'Pious — a blessing with every coin'],
  [6, 6, 'Gossip — knows everyone\'s business and shares it'],
  [7, 7, 'Gruff, but fair'],
  [8, 8, 'Weary — been doing this too long'],
  [9, 9, 'Brisk and businesslike'],
  [10, 10, 'Friendly, chatty'],
  [11, 11, 'Polite, guarded with strangers'],
  [12, 12, 'Distracted — something else on their mind'],
  [13, 13, 'Proud of the work, touchy about criticism'],
  [14, 14, 'Haggler — enjoys the argument more than the money'],
  [15, 15, 'Nervous — owes someone'],
  [16, 16, 'Flirt'],
  [17, 17, 'Cold, contemptuous of customers'],
  [18, 18, 'Retired adventurer, scars and stories'],
]);

export const OWNER_WANT = t('Owner wants', '2d8', [
  [2, 2, 'Revenge on whoever ruined their old life'],
  [3, 3, 'To sell up and leave town'],
  [4, 4, 'A rare ingredient or material they can\'t get here'],
  [5, 5, 'A good match for their child'],
  [6, 6, 'To outdo the rival across the street'],
  [7, 8, 'To pay off a debt'],
  [9, 10, 'Steady trade and a quiet life'],
  [11, 11, 'To expand — buy the building next door'],
  [12, 12, 'Respect from the guild'],
  [13, 13, 'News of a relative who went off adventuring'],
  [14, 14, 'Protection from the local toughs'],
  [15, 15, 'Someone to take over the business'],
  [16, 16, 'To be left alone by the town watch'],
]);

export const STAFF = t('Staff', '2d6', [
  [2, 3, 'Nobody — the owner does it all'],
  [4, 6, 'One helper (an apprentice, a spouse, a hired hand)'],
  [7, 9, 'Two or three hands'],
  [10, 11, 'Half a dozen staff'],
  [12, 12, 'A dozen or more, with a foreman or steward over them'],
]);

/** 2d6 + the same lifestyle offset as CONDITION. */
export const SECURITY = t('Security', '2d6', [
  [2, 3, 'None to speak of — a latch'],
  [4, 6, 'A stout door and a bar'],
  [7, 8, 'A good lock and a dog'],
  [9, 10, 'Barred windows, a locked strongbox, someone sleeps on the premises'],
  [11, 11, 'A hired guard on the door'],
  [12, 12, 'Guards, a vault or warded strongroom, and friends in the watch'],
]);

export const REGULARS = t('Regulars', '2d8', [
  [2, 2, 'Off-duty watchmen'],
  [3, 3, 'Students and scribes'],
  [4, 4, 'Priests and lay brothers'],
  [5, 5, 'Sailors and bargemen'],
  [6, 6, 'Farmers in from the country'],
  [7, 8, 'Local craftsfolk'],
  [9, 10, 'Neighbours from the same street'],
  [11, 11, 'Merchants and their clerks'],
  [12, 12, 'Travellers passing through'],
  [13, 13, 'Servants from the big houses'],
  [14, 14, 'Old soldiers'],
  [15, 15, 'Thieves and fences, discreetly'],
  [16, 16, 'Minor nobility slumming it'],
]);

/** 3d6 — the one thing you remember about the place. */
export const QUIRK = t('Quirk', '3d6', [
  [3, 3, 'A ghost the owner swears is harmless'],
  [4, 4, 'A caged bird that repeats things it overheard'],
  [5, 5, 'Everything is a little too small, built for halflings'],
  [6, 6, 'A cat that picks favourites among the customers'],
  [7, 7, 'A wall covered in letters from people who never came back'],
  [8, 8, 'A clock that runs an hour fast and everyone works by it'],
  [9, 9, 'A creaking board by the door announces everyone'],
  [10, 10, 'The owner\'s child does the sums, faster than anyone'],
  [11, 11, 'A trophy on the wall — a head, a sword, a broken shield — with a story'],
  [12, 12, 'Smells strongly of something unrelated to the trade'],
  [13, 13, 'A rule chalked on the wall that everyone obeys and nobody explains'],
  [14, 14, 'Sells one thing on the side that has nothing to do with the rest'],
  [15, 15, 'A painted portrait whose eyes have been scratched out'],
  [16, 16, 'Music from somewhere inside, at all hours'],
  [17, 17, 'A trapdoor nobody admits to'],
  [18, 18, 'A shrine to a forgotten god in the corner, kept fresh'],
]);

/** Rolled only on a hook chance (index.ts): 2d6 ≥ 10. */
export const HOOK = t('Hook', '2d8', [
  [2, 2, 'The cellar connects to old tunnels under the town'],
  [3, 3, 'The owner is an informant for a faction'],
  [4, 4, 'Stolen goods pass through the back room'],
  [5, 5, 'Someone was killed here, and it was never solved'],
  [6, 6, 'A regular has not been seen for a week; his tab is still open'],
  [7, 8, 'The owner is quietly behind on payments to a dangerous lender'],
  [9, 10, 'A local tough leans on the place for protection money'],
  [11, 11, 'A partner wants the owner out and is not above sabotage'],
  [12, 12, 'Something valuable is hidden in the walls, and the owner doesn\'t know'],
  [13, 13, 'A cult meets here after hours'],
  [14, 14, 'The owner is not who they say they are'],
  [15, 15, 'The building is cursed — every owner has ended badly'],
  [16, 16, 'A door in the back leads somewhere it shouldn\'t'],
]);

/** When it's shut (outside `hours`). */
export const CLOSED = t('Closed', '2d6', [
  [2, 3, 'Dark and silent, the door barred'],
  [4, 6, 'Shuttered; a lamp burns upstairs where the owner lives'],
  [7, 9, 'Closed — someone inside is cleaning up, and might open for a knock and a good reason'],
  [10, 11, 'Closed, but voices carry from the back room'],
  [12, 12, 'Closed, yet the door is ajar'],
]);

/** Rolled for every place, in this order (CONDITION and SECURITY get the lifestyle offset). */
export const SHARED_TABLES = [OWNERSHIP, SIZE, AGE, CONDITION, MATERIAL, EXTERIOR, SIGN, OWNER_SPECIES, OWNER_AGE, OWNER_MANNER, OWNER_WANT, STAFF, SECURITY, REGULARS, QUIRK] as const;
