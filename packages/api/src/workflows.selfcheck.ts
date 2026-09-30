// Self-check for the text/audio workflow split: `tsx src/workflows.selfcheck.ts` from packages/api.
// Covers the save guard (routes/config.ts), the legacy narration → audio workflow migration (storage.ts)
// and Custom Providers: validation, resolution and param handling.
import type { AiWorkflow, AppConfig, CustomAudioProvider, CustomTextProvider } from 'shared';
import { workflowsError, customProvidersError } from './routes/config.ts';
import { migrateNarration } from './storage.ts';
import { pcmFormat, wavHeader, ttsTarget } from './routes/narration.ts';
import { resolveTier } from './providers/index.ts';
import { paramsBody } from './providers/custom.ts';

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

// ── Custom Providers ──
const llm: CustomTextProvider = { id: 'llm', name: 'Local LLM', type: 'text', baseUrl: 'http://localhost:1234/v1', apiKey: '', models: ['gpt-oss-20b'], params: [{ key: 'temperature', value: '0.7' }] };
const tts: CustomAudioProvider = { id: 'tts', name: 'Kokoro', type: 'audio', host: 'http://localhost:8880', endpoint: '/tts', textAttribute: 'input', voiceAttribute: 'voice', voices: ['bella', 'adam'], params: [{ key: 'speed', value: '1.2' }] };
const providers = [llm, tts];
const textRef: AiWorkflow = { ...text, models: [{ provider: 'customProvider', providerId: 'llm', model: 'gpt-oss-20b' }] } as AiWorkflow;
const audioRef: AiWorkflow = { ...audio, voices: [{ provider: 'customProvider', providerId: 'tts', voice: 'adam' }] };

if (customProvidersError(providers) !== null) throw new Error('valid custom providers rejected');
if (!customProvidersError([llm, { ...tts, id: 'llm' }])) throw new Error('duplicate provider id accepted');
if (!customProvidersError([{ ...llm, baseUrl: 'localhost:1234' }])) throw new Error('base URL without scheme accepted');
if (!customProvidersError([{ ...tts, voices: [] }])) throw new Error('audio provider without voices accepted');
if (!customProvidersError([{ ...tts, voices: ['bella', ' '] }])) throw new Error('blank voice accepted');
if (!customProvidersError([{ ...llm, params: [{ key: 'top_p', value: '1' }, { key: 'top_p', value: '0.9' }] }])) throw new Error('duplicate param key accepted');
if (!customProvidersError([{ ...llm, params: [{ key: 'messages', value: '[]' }] }])) throw new Error('reserved text param accepted');
if (!customProvidersError([{ ...tts, params: [{ key: 'input', value: 'x' }] }])) throw new Error('param clashing with the text attribute accepted');

if (workflowsError([textRef, audioRef], providers) !== null) throw new Error('valid provider refs rejected');
if (!workflowsError([textRef], [tts])) throw new Error('deleted text provider still accepted');
if (!workflowsError([audioRef], [llm, { ...tts, voices: ['bella'] }])) throw new Error('removed voice still accepted');
if (!workflowsError([{ ...audioRef, voices: [{ provider: 'customProvider', providerId: 'llm', voice: 'gpt-oss-20b' }] }], providers)) throw new Error('audio workflow on a text provider accepted');

if (JSON.stringify(paramsBody([{ key: 't', value: '0.7' }, { key: 'b', value: 'true' }, { key: 's', value: 'hello' }, { key: 'a', value: '["x"]' }])) !== '{"t":0.7,"b":true,"s":"hello","a":["x"]}') throw new Error('params not JSON-coerced');
const resolved = resolveTier({ provider: 'customProvider', providerId: 'llm', model: 'gpt-oss-20b', timeoutSeconds: 30 }, providers);
if (resolved?.tier.provider !== 'custom' || resolved.tier.baseUrl !== llm.baseUrl || resolved.tier.timeoutSeconds !== 30 || resolved.extra['temperature'] !== 0.7) throw new Error('provider tier not resolved');
if (resolveTier({ provider: 'customProvider', providerId: 'gone', model: 'x' }, providers) !== null) throw new Error('deleted provider tier resolved');
const target = ttsTarget({ provider: 'customProvider', providerId: 'tts', voice: 'adam' }, providers);
if (target?.host !== tts.host || target.voiceName !== 'adam' || target.extra['speed'] !== 1.2) throw new Error('provider voice not resolved');
if (ttsTarget({ provider: 'customProvider', providerId: 'llm', voice: 'adam' }, providers) !== null) throw new Error('text provider resolved as a voice');

console.log('workflows selfcheck ok');
