// Self-check for the text/audio workflow split: `tsx src/workflows.selfcheck.ts` from packages/api.
// Covers the save guard (routes/config.ts) and the legacy narration → audio workflow migration (storage.ts).
import type { AiWorkflow, AppConfig } from 'shared';
import { workflowsError } from './routes/config.ts';
import { migrateNarration } from './storage.ts';
import { pcmFormat, wavHeader } from './routes/narration.ts';

const text: AiWorkflow = { id: 't', name: 'Story', type: 'text', enabled: true, models: [], features: ['dmChatResponse'] };
const audio: AiWorkflow = { id: 'a', name: 'Voice', type: 'audio', enabled: true, voices: [{ provider: 'browser' }], features: ['dmNarration'] };

if (workflowsError([text, audio]) !== null) throw new Error('valid text + audio workflows rejected');
if (!workflowsError([{ ...audio, features: ['dmChatResponse'] } as unknown as AiWorkflow])) throw new Error('audio workflow claiming a text feature accepted');
if (!workflowsError([{ ...text, features: ['dmNarration'] } as unknown as AiWorkflow])) throw new Error('text workflow claiming an audio feature accepted');
if (!workflowsError([{ ...audio, voices: [{ provider: 'browser' }, { provider: 'browser' }] }])) throw new Error('audio workflow with two voices accepted');
if (!workflowsError([audio, { ...audio, id: 'b', name: 'Voice 2' }])) throw new Error('feature claimed twice accepted');
if (workflowsError([audio, { ...audio, id: 'b', name: 'Voice 2', enabled: false }]) !== null) throw new Error('disabled duplicate owner rejected');
if (!workflowsError([{ ...text, type: undefined } as unknown as AiWorkflow])) throw new Error('untyped workflow accepted');
const custom = { provider: 'custom', host: 'http://localhost:8880', endpoint: '/tts', textAttribute: 'input', voiceAttribute: 'voice', voiceName: 'bella' } as const;
if (workflowsError([{ ...audio, voices: [custom] }]) !== null) throw new Error('valid custom voice rejected');
if (!workflowsError([{ ...audio, voices: [{ ...custom, host: 'localhost:8880' }] }])) throw new Error('custom host without scheme accepted');
if (!workflowsError([{ ...audio, voices: [{ ...custom, voiceName: ' ' }] }])) throw new Error('custom voice without a name accepted');
if (!workflowsError([{ ...audio, voices: [{ ...custom, textAttribute: '' }] }])) throw new Error('custom voice without a text attribute accepted');
if (!workflowsError([{ ...audio, voices: [{ ...custom, textAttribute: 'voice' }] }])) throw new Error('custom voice with clashing attributes accepted');

const base = { workflows: [text] } as AppConfig;
type Legacy = Parameters<typeof migrateNarration>[0];
const migrated = migrateNarration({ ...base, narration: { model: 'tts-1', voice: 'nova' } } as Legacy);
const voiceWf = migrated.workflows.find(w => w.type === 'audio');
if (!voiceWf || voiceWf.type !== 'audio' || JSON.stringify(voiceWf.voices) !== JSON.stringify([{ provider: 'openai', model: 'gpt-4o-mini-tts', voice: 'nova' }])) throw new Error('tts-1 narration not migrated to an openai voice');
if ('narration' in migrated) throw new Error('legacy narration block not dropped');
const browser = migrateNarration({ ...base, narration: { model: 'browser', voice: 'onyx' } } as Legacy).workflows.find(w => w.type === 'audio');
if (!browser || browser.type !== 'audio' || browser.voices[0]?.provider !== 'browser') throw new Error('browser narration not migrated');
if (migrateNarration({ ...base, narration: { model: 'none', voice: 'onyx' } } as Legacy).workflows.length !== 1) throw new Error('none narration created a workflow');
if (workflowsError(migrated.workflows) !== null) throw new Error('migrated config fails the save guard');

if (JSON.stringify(pcmFormat('audio/L16;rate=24000;channels=1')) !== '{"rate":24000,"channels":1}') throw new Error('L16 type not parsed');
if (JSON.stringify(pcmFormat('audio/L16; rate=22050; channels=2')) !== '{"rate":22050,"channels":2}') throw new Error('spaced L16 params not parsed');
if (pcmFormat('audio/mpeg') !== null) throw new Error('mp3 treated as raw PCM');
const wav = wavHeader(24000, 1);
if (wav.length !== 44 || wav.toString('ascii', 8, 16) !== 'WAVEfmt ' || wav.readUInt32LE(24) !== 24000 || wav.readUInt32LE(28) !== 48000) throw new Error('bad WAV header');

console.log('workflows selfcheck ok');
