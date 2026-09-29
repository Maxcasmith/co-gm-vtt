// Standalone check for withCurrentState — `tsx src/effects.withCurrentState.selfcheck.ts` from packages/api.
// Asserts: the section is added before the first ## section, a second write replaces the first
// (never stacks), later appended SCENE_BUILD facts are untouched, and a missing file is created.
import { withCurrentState } from './effects.ts';
import { processVdmResponse } from './tag-processor.ts';
import type { StoryProviderAdapter } from './providers/index.ts';

const file = '---\nslug: taproom\n---\n\n# Taproom\n\nSix villagers sit at the tables.\n\n## Session Notes\nArrived.\n\n## DM Notes\nSecret.\n- appended scene fact';
const once = withCurrentState(file, 'Taproom', 'Empty and dark; Marjorie in the snug.');
if (!/Six villagers sit at the tables\.\n\n## Current State\nEmpty and dark; Marjorie in the snug\.\n\n## Session Notes/.test(once)) throw new Error(`not placed before Session Notes:\n${once}`);
const twice = withCurrentState(once, 'Taproom', 'Six patrons back; Marjorie polishing.');
if ((twice.match(/## Current State/g) ?? []).length !== 1 || twice.includes('Empty and dark')) throw new Error(`second write stacked:\n${twice}`);
if (!twice.endsWith('- appended scene fact') || !twice.includes('## DM Notes\nSecret.')) throw new Error(`other sections damaged:\n${twice}`);
const created = withCurrentState(null, 'Cellar', 'Hatch propped open.');
if (created !== '# Cellar\n\n## Current State\nHatch propped open.\n\n## Scene Notes\n') throw new Error(`created = ${JSON.stringify(created)}`);
// The tags themselves parse into the effects that call it.
const { effects } = await processVdmResponse('The room empties. [[SCENE_STATE:The Taproom:Empty and dark.]] [[NPC_STATE:Marjorie Fell:In the snug.]]', { complete: async () => '' } as unknown as StoryProviderAdapter);
const kinds = effects.map(e => e.type === 'scene_state' ? `scene:${e.locationName}:${e.state}` : e.type === 'npc_state' ? `npc:${e.npcName}:${e.state}` : e.type).join('|');
if (kinds !== 'scene:The Taproom:Empty and dark.|npc:Marjorie Fell:In the snug.') throw new Error(`parsed = ${kinds}`);
console.log('withCurrentState selfcheck OK');
process.exit(0);
