// Standalone check for localTextStore.put's atomicity — `tsx src/storage/local.atomicPut.selfcheck.ts`
// from packages/api. Hammers one file with large JSON writes while reading it concurrently: every
// read must parse (a torn write used to give "Unexpected end of JSON input"), and no .tmp leaks into list().
import { localTextStore } from './local.ts';

const dir = '__selfcheck-atomic-put__';
const key = `${dir}/big.json`;
const body = (n: number) => JSON.stringify({ n, pad: 'x'.repeat(2_000_000) });
try {
  await localTextStore.put(key, body(0));
  const writes = Array.from({ length: 20 }, (_, i) => localTextStore.put(key, body(i + 1)));
  const reads = Array.from({ length: 200 }, async () => { JSON.parse((await localTextStore.get(key))!); });
  await Promise.all([...writes, ...reads]);
  const names = await localTextStore.list(dir);
  if (names.join() !== 'big.json') throw new Error(`list() = ${names.join()}`);
  // A write racing the folder's deletion is dropped quietly, not an unhandled crash.
  await Promise.all([localTextStore.put(`${dir}/late/x.json`, body(0)), localTextStore.deletePrefix(`${dir}/late`)]);
  console.log('atomic put selfcheck OK');
} finally {
  await localTextStore.deletePrefix(dir);
}
process.exit(0);
