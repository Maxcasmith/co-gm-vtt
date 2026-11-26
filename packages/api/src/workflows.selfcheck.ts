// Self-check for the text/audio/image workflow split: `tsx src/workflows.selfcheck.ts` from packages/api.
// Covers the save guard (routes/config.ts), the legacy narration → audio and image toggles → image workflow migrations (storage.ts)
// and Custom Providers: validation, resolution and param handling.
import type { AiWorkflow, AppConfig, CustomAudioProvider, CustomImageProvider, CustomTextProvider } from 'shared';
import { workflowsError, customProvidersError } from './routes/config.ts';
import { migrateCoverArt, migrateImage, migrateNarration } from './storage.ts';
import { pcmFormat, wavHeader, ttsTarget } from './routes/narration.ts';
import { imageFeatureOn, resolveTier } from './providers/index.ts';
import { paramsBody } from './providers/custom.ts';
import { imageChain, imageGenerator, resolveImageTier, type ImageNode } from './providers/imageChain.ts';
import type { ImageCall } from './providers/openai.ts';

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

// ── Image workflows ──
const image: AiWorkflow = { id: 'i', name: 'Images', type: 'image', enabled: true, models: [{ provider: 'openai', model: 'gpt-image-2' }], features: ['tilesets', 'coverArt'] };
if (workflowsError([text, audio, image]) !== null) throw new Error('valid image workflow rejected');
if (!workflowsError([{ ...text, features: ['tilesets'] } as unknown as AiWorkflow])) throw new Error('text workflow claiming an image feature accepted');
if (!workflowsError([{ ...image, features: ['dmNarration'] } as unknown as AiWorkflow])) throw new Error('image workflow claiming an audio feature accepted');
if (!workflowsError([image, { ...image, id: 'j' }])) throw new Error('image feature claimed twice accepted');
type OldImage = Parameters<typeof migrateImage>[0];
const imaged = migrateImage({ ...base, image: { generateTilesets: true, generateStoryboard: false, generateBestiaryPortraits: true, generatePropImages: false } } as OldImage);
const imageWf = imaged.workflows.find(w => w.type === 'image');
if (JSON.stringify(imageWf?.features) !== '["tilesets","bestiaryPortraits","coverArt"]' || !imageWf?.enabled) throw new Error('image toggles not migrated (on ones + coverArt)');
if (imageWf?.type !== 'image' || JSON.stringify(imageWf.models) !== '[{"provider":"openai","model":"gpt-image-2"}]') throw new Error('migrated image workflow has no OpenAI card');
if ('image' in imaged) throw new Error('legacy image block not dropped');
if (migrateImage({ ...base, workflows: [text, image], image: { generateTilesets: false } } as OldImage).workflows.length !== 2) throw new Error('image migration ran over an existing image workflow');
if (workflowsError(imaged.workflows) !== null) throw new Error('migrated image config fails the save guard');
if (!imageFeatureOn(imaged, 'tilesets') || imageFeatureOn(imaged, 'propImages')) throw new Error('imageFeatureOn misreads ticked features');
if (imageFeatureOn({ workflows: [{ ...image, enabled: false }] } as AppConfig, 'tilesets')) throw new Error('disabled image workflow still gates on');
const env = process.env.NODE_ENV;
const skipping = { workflows: [image], devSkipArt: true } as AppConfig;
process.env.NODE_ENV = 'development';
if (imageFeatureOn(skipping, 'tilesets') || imageFeatureOn(skipping, 'coverArt')) throw new Error('Skip art generation did not close the gate');
process.env.NODE_ENV = 'production';
if (!imageFeatureOn(skipping, 'tilesets')) throw new Error('Skip art generation applied outside development');
process.env.NODE_ENV = env;
type OldCover = Parameters<typeof migrateCoverArt>[0];
const coverOff = migrateCoverArt({ workflows: [image], devCoverArt: false } as OldCover);
if (JSON.stringify(coverOff.workflows[0]?.features) !== '["tilesets"]' || 'devCoverArt' in coverOff) throw new Error('devCoverArt off not migrated to an unticked coverArt');
if (JSON.stringify(migrateCoverArt({ workflows: [image], devCoverArt: true } as OldCover).workflows[0]?.features) !== '["tilesets","coverArt"]') throw new Error('devCoverArt on lost coverArt');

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

// ── Image chains ──
const sd: CustomImageProvider = { id: 'sd', name: 'Local SD', type: 'image', baseUrl: 'http://localhost:7860/v1', apiKey: '', models: ['sdxl'], params: [{ key: 'steps', value: '20' }], transparent: false, reference: false };
if (customProvidersError([sd]) !== null) throw new Error('valid image provider rejected');
if (!customProvidersError([{ ...sd, baseUrl: 'localhost:7860' }])) throw new Error('image base URL without scheme accepted');
if (!customProvidersError([{ ...sd, params: [{ key: 'prompt', value: 'x' }] }])) throw new Error('reserved image param accepted');
if (!customProvidersError([{ ...sd, transparent: undefined } as unknown as CustomImageProvider])) throw new Error('image provider without abilities accepted');
const sdFlow: AiWorkflow = { ...image, models: [{ provider: 'customProvider', providerId: 'sd', model: 'sdxl' }, { provider: 'openai', model: 'gpt-image-2' }] };
if (workflowsError([sdFlow], [sd]) !== null) throw new Error('valid image chain rejected');
if (!workflowsError([sdFlow], [])) throw new Error('image chain on a deleted provider accepted');
if (!workflowsError([sdFlow], [{ ...sd, models: ['flux'] }])) throw new Error('image chain on a delisted model accepted');
if (!workflowsError([{ ...image, models: undefined } as unknown as AiWorkflow])) throw new Error('image workflow without a chain accepted');

const keyed = { apiKeys: { openai: 'sk', anthropic: '', deepseek: '', kimi: '', qwen: '' }, customProviders: [sd] };
const sdNode = resolveImageTier({ provider: 'customProvider', providerId: 'sd', model: 'sdxl', timeoutSeconds: 30 }, keyed)!;
if (sdNode.call.baseUrl !== sd.baseUrl || sdNode.call.extra?.['steps'] !== 20 || sdNode.call.timeoutSeconds !== 30 || sdNode.transparent) throw new Error('custom image card not resolved');
if (resolveImageTier({ provider: 'openai', model: 'gpt-image-2' }, { ...keyed, apiKeys: { ...keyed.apiKeys, openai: '' } }) !== null) throw new Error('keyless OpenAI card resolved');
const oaNode = resolveImageTier({ provider: 'openai', model: 'gpt-image-2' }, keyed)!;
const calls: ImageCall[] = [];
const fake = (fail: string[]) => async (c: ImageCall) => { calls.push(c); if (fail.includes(c.model)) throw new Error(`${c.model} down`); return Buffer.from(c.model); };
const run = async (nodes: ImageNode[], fail: string[], req: Parameters<ReturnType<typeof imageChain>>[0]) => { calls.length = 0; return (await imageChain(nodes, fake(fail))(req)).toString(); };
if (await run([sdNode, oaNode], ['sdxl'], { prompt: 'p', size: '1024x1024' }) !== 'gpt-image-2') throw new Error('chain did not fall back past a failing card');
if (await run([sdNode, oaNode], [], { prompt: 'p', size: '1024x1024', background: 'transparent' }) !== 'gpt-image-2' || calls.length !== 1) throw new Error('chain sent a transparent call to a card that cannot');
await run([sdNode, oaNode], [], { prompt: 'p', size: '1024x1024', reference: Buffer.from('r') });
if (calls[0]?.model !== 'sdxl' || calls[0].reference !== undefined) throw new Error('reference sent to a card that cannot take one');
await run([oaNode], [], { prompt: 'p', size: '1024x1024', reference: Buffer.from('r') });
if (!calls[0]?.reference) throw new Error('reference dropped on a card that takes one');
if (await imageChain([sdNode], fake([]))({ prompt: 'p', size: '1x1', background: 'transparent' }).then(() => 'drew', () => 'threw') !== 'threw') throw new Error('transparent call with no capable card did not throw');
const cfg = { ...keyed, workflows: [sdFlow] } as AppConfig;
if (!imageGenerator(cfg, 'tilesets')) throw new Error('ticked feature has no generator');
if (!imageGenerator(cfg, 'npcFaces')) throw new Error('unticked admin feature lost its OpenAI fallback');
if (imageGenerator({ ...cfg, apiKeys: { ...keyed.apiKeys, openai: '' } }, 'npcFaces') !== null) throw new Error('unticked feature drew with no OpenAI key');

console.log('workflows selfcheck ok');
