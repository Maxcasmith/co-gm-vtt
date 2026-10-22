// Standalone check for normalizeEnvironmentVfx — `LLM_STUB=1 tsx src/dungeon/manifest.environmentVfx.selfcheck.ts`
// from packages/api. Whatever the model sends for a room's air, the client must get something it can draw.
import { normalizeEnvironmentVfx } from './manifest.ts';

const assert = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

assert(normalizeEnvironmentVfx(undefined) === undefined, 'missing field = none');
assert(normalizeEnvironmentVfx([]) === undefined, 'empty list = none');
assert(normalizeEnvironmentVfx([{ kind: 'hail' }, null, 'fog']) === undefined, 'unknown kinds dropped, nothing left = none');
assert(normalizeEnvironmentVfx([{ kind: 'rain' }, { kind: 'snow' }]) === undefined, 'rain and snow are the sky\'s, never a room\'s');

const [embers, fog] = normalizeEnvironmentVfx([
  { kind: 'embers', color: 'blue', intensity: 4, speed: -1, opacity: 'high', direction: -90, scale: 0.9 },
  { kind: 'rain' },
  { kind: 'fog', color: '#33AA55', scale: 2 },
])!;
assert(embers!.kind === 'embers' && embers!.color === '#ff8a3d', `bad colour falls back to the kind's own: ${JSON.stringify(embers)}`);
assert(embers!.intensity === 1 && embers!.speed === 0 && embers!.opacity === 0.8, `numbers clamped / defaulted: ${JSON.stringify(embers)}`);
assert(embers!.direction === 270, `direction wrapped into 0-360: ${embers!.direction}`);
assert(embers!.scale === 0.9, `scale kept on every kind: ${embers!.scale}`);
assert(fog!.color === '#33AA55' && fog!.scale === 1 && fog!.speed === 0.2, `fog kept colour, clamped scale, default speed: ${JSON.stringify(fog)}`);

console.log('normalizeEnvironmentVfx: OK');
