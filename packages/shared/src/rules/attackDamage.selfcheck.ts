// npx tsx src/rules/attackDamage.selfcheck.ts: every type of damage a creature's hit deals, and its average.
// shared has no node types, so a tiny assert, as enemySkill.selfcheck does.
const equal = (actual: unknown, expected: unknown) => { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`); };
import { attackAverage, attackDamages } from "./attackDamage.ts";

// A block from before `extra`: one type, read off its name when it has none.
equal(attackDamages({ name: "Claw", damage: "1d6+2" }), [{ damage: "1d6+2", damageType: "Slashing" }]);
equal(attackAverage({ name: "Claw", damage: "1d6+2" }), 5.5);

const blade = { name: "Blade", damage: "2d6+3", damageType: "Slashing", extra: [{ damage: "1d8", damageType: "Fire" }, { damage: "1d4", damageType: "Cold" }] };
equal(attackDamages(blade).map(d => d.damageType), ["Slashing", "Fire", "Cold"]);
equal(attackAverage(blade), 10 + 4.5 + 2.5);

// A type that averages under zero deals none, so it never takes away from the rest.
equal(attackAverage({ ...blade, extra: [{ damage: "1d4-6", damageType: "Fire" }] }), 10);

console.log("attackDamage selfcheck OK");
