// Runnable check: `api/node_modules/.bin/tsx shared/src/types/height.selfcheck.ts` (from packages/).
import { gap3dFt, heightGapFt } from './combat.ts';
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`${String(a)} !== ${String(b)} ${m}`); };
const here = { gx: 0, gy: 0 }, next = { gx: 1, gy: 0 };
eq(gap3dFt(here, 'Medium', 0, next, 'Medium', 0), 5, 'adjacent on the ground');
eq(gap3dFt(here, 'Medium', 0, next, 'Medium', 5), 5, 'a flyer 5 ft up, alongside, is in reach');
eq(gap3dFt(here, 'Medium', 0, next, 'Medium', 10), 10, '10 ft up needs a reach weapon');
eq(gap3dFt(here, 'Medium', 0, here, 'Medium', 30), 30, 'straight overhead');
eq(heightGapFt(0, 'Large', 10, 'Medium'), 5, 'a Large creature stands 10 ft tall');
eq(gap3dFt(here, 'Medium', 0, { gx: 6, gy: 0 }, 'Medium', 10), 30, 'far away, the grid distance wins');
eq(heightGapFt(30, 'Medium', 30, 'Medium'), 0, 'two flyers level');
console.log('height selfcheck ok');
