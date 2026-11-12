// Runnable check: `api/node_modules/.bin/tsx shared/src/types/conditionInfo.selfcheck.ts` (from packages/).
// The Record type makes every condition have an entry; this catches one left blank.
import { CONDITIONS } from './conditions.ts';
import { CONDITION_INFO } from './conditionInfo.ts';

for (const name of [...CONDITIONS, 'Exhaustion' as const]) {
  const info = CONDITION_INFO[name];
  if (!info.text.trim() || (info.here !== undefined && !info.here.trim())) throw new Error(`${name} has no description`);
}
console.log('conditionInfo selfcheck ok');
