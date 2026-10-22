// Standalone check for normalizeEnvironmentVfx — `LLM_STUB=1 tsx src/dungeon/manifest.environmentVfx.selfcheck.ts`
// from packages/api. Whatever the model sends for a room's weather, the client must get something it can draw.
import { normalizeEnvironmentVfx } from './manifest.ts';

const assert = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

assert(normalizeEnvironmentVfx(undefined) === undefined, 'missing field = none');
assert(normalizeEnvironmentVfx([]) === undefined, 'empty list = none');
assert(normalizeEnvironmentVfx([{ kind: 'hail' }, null, 'rain']) === undefined, 'unknown kinds dropped, nothing left = none');

const [rain, fog] = normalizeEnvironmentVfx([
  { kind: 'rain', color: 'blue', intensity: 4, speed: -1, opacity: 'high', direction: -90, scale: 0.9 },
  { kind: 'fog', color: '#33AA55', scale: 2 },
])!;
assert(rain!.kind === 'rain' && rain!.color === '#9aa0a6', `bad colour falls back to grey: ${JSON.stringify(rain)}`);
assert(rain!.intensity === 1 && rain!.speed === 0 && rain!.opacity === 0.5, `numbers clamped / defaulted: ${JSON.stringify(rain)}`);
assert(rain!.direction === 270, `direction wrapped into 0-360: ${rain!.direction}`);
assert(rain!.scale === 0.9, `scale kept on every kind: ${rain!.scale}`);
assert(fog!.color === '#33AA55' && fog!.scale === 1 && fog!.speed === 0.2, `fog kept colour, clamped scale, default speed: ${JSON.stringify(fog)}`);

const [snow] = normalizeEnvironmentVfx([{ kind: 'snow' }])!;
assert(snow!.color === '#eef1f5', `snow defaults to white, not rain grey: ${snow!.color}`);

console.log('normalizeEnvironmentVfx: OK');
