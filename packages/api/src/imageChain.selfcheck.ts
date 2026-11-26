// Stub-server check for image chains: `tsx src/imageChain.selfcheck.ts` from packages/api. A local HTTP server plays a
// Custom Providers image server, so the real requests go out (providers/openai.ts requestImage): JSON generations,
// multipart edits with the reference, params and transparency in the body, b64 and url answers, a failing card falling
// through to the next, the /models check Test Connections uses. Nothing paid is called.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppConfig, CustomImageProvider } from 'shared';
import { imageGenerator, resolveImageTier } from './providers/imageChain.ts';
import { customValidateKey } from './providers/custom.ts';

const PNG = Buffer.from('fake-png-bytes');
const seen: { path: string; type: string; body: string }[] = [];
const read = (req: IncomingMessage) => new Promise<string>(done => { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => done(b)); });

const server = createServer(async (req, res) => {
  const body = await read(req);
  seen.push({ path: req.url ?? '', type: req.headers['content-type'] ?? '', body });
  if (req.url === '/v1/models') { res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"data":[]}'); return; }
  if (req.url === '/file.png') { res.writeHead(200, { 'Content-Type': 'image/png' }).end(PNG); return; }
  const model = req.headers['content-type']?.startsWith('application/json') ? (JSON.parse(body) as { model: string }).model : /name="model"\r\n\r\n([^\r]+)/.exec(body)?.[1];
  if (model === 'broken') { res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":{"message":"down"}}'); return; }
  const item = model === 'by-url' ? { url: `http://127.0.0.1:${port}/file.png` } : { b64_json: PNG.toString('base64') };
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [item] }));
});
await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
const port = (server.address() as AddressInfo).port;
const baseUrl = `http://127.0.0.1:${port}/v1`;

const provider = (id: string, over: Partial<CustomImageProvider> = {}): CustomImageProvider =>
  ({ id, name: id, type: 'image', baseUrl, apiKey: '', models: ['good', 'broken', 'by-url'], params: [{ key: 'steps', value: '20' }], transparent: true, reference: true, ...over });
const config = (models: { providerId: string; model: string }[], providers: CustomImageProvider[]) => ({
  apiKeys: { openai: '', anthropic: '', deepseek: '', kimi: '', qwen: '' },
  customProviders: providers,
  workflows: [{ id: 'i', name: 'Images', type: 'image', enabled: true, features: ['tilesets', 'npcFaces'], models: models.map(m => ({ provider: 'customProvider' as const, ...m })) }],
}) as unknown as AppConfig;

try {
  // JSON generations: params, size, transparency all in the body; b64 decoded.
  const gen = imageGenerator(config([{ providerId: 'a', model: 'good' }], [provider('a')]), 'tilesets')!;
  assert.deepEqual(await gen({ prompt: 'a tileset', size: '1024x1024', background: 'transparent' }), PNG);
  const sent = JSON.parse(seen.at(-1)!.body) as Record<string, unknown>;
  assert.equal(seen.at(-1)!.path, '/v1/images/generations');
  assert.deepEqual([sent.model, sent.prompt, sent.size, sent.steps, sent.background, sent.output_format], ['good', 'a tileset', '1024x1024', 20, 'transparent', 'png']);

  // Multipart edits when a reference rides along to a card that takes one.
  assert.deepEqual(await gen({ prompt: 'a face', size: '1024x1024', reference: Buffer.from('portrait') }), PNG);
  assert.equal(seen.at(-1)!.path, '/v1/images/edits');
  assert.ok(seen.at(-1)!.type.startsWith('multipart/form-data') && seen.at(-1)!.body.includes('portrait') && seen.at(-1)!.body.includes('name="steps"'), 'edit is multipart with the reference and params');

  // A card that can't take a reference gets the prompt alone, as JSON.
  const noRef = imageGenerator(config([{ providerId: 'b', model: 'good' }], [provider('b', { reference: false })]), 'tilesets')!;
  await noRef({ prompt: 'p', size: '512x512', reference: Buffer.from('portrait') });
  assert.equal(seen.at(-1)!.path, '/v1/images/generations', 'no-reference card sent to generations');

  // A url answer is fetched.
  const byUrl = imageGenerator(config([{ providerId: 'a', model: 'by-url' }], [provider('a')]), 'tilesets')!;
  assert.deepEqual(await byUrl({ prompt: 'p', size: '512x512' }), PNG);

  // A failing card falls through to the next; every card failing throws.
  seen.length = 0;
  const chain = imageGenerator(config([{ providerId: 'a', model: 'broken' }, { providerId: 'a', model: 'good' }], [provider('a')]), 'tilesets')!;
  assert.deepEqual(await chain({ prompt: 'p', size: '512x512' }), PNG);
  assert.equal(seen.filter(s => s.path === '/v1/images/generations').length, 2, 'broken card tried, then the next');
  const allBroken = imageGenerator(config([{ providerId: 'a', model: 'broken' }], [provider('a')]), 'tilesets')!;
  assert.equal(await allBroken({ prompt: 'p', size: '512x512' }).then(() => 'drew', () => 'threw'), 'threw');

  // A transparent call skips a card that can't, without sending it anything.
  seen.length = 0;
  const opaque = imageGenerator(config([{ providerId: 'c', model: 'good' }, { providerId: 'a', model: 'good' }], [provider('c', { transparent: false }), provider('a')]), 'npcFaces')!;
  await opaque({ prompt: 'faces', size: '1024x1024', background: 'transparent' });
  assert.equal(seen.length, 1, 'opaque card skipped for a transparent call');

  // Test Connections: the /models check on a resolved custom card.
  const node = resolveImageTier({ provider: 'customProvider', providerId: 'a', model: 'good' }, config([], [provider('a')]))!;
  assert.equal(await customValidateKey(node.call.baseUrl, node.call.apiKey), true);

  console.log('imageChain stub-server selfcheck ok');
} finally {
  server.close();
}
