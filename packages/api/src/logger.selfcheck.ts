// Check for the crash log — `tsx src/logger.selfcheck.ts` from packages/api. A promise nobody catches (a socket
// handler's `void (async () => …)()`) must land in storage/logs with its stack and leave the server up: veyr-c3
// 2026-11-25, a failed Athletics roll took the session down with nothing logged.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const marker = `selfcheck-${Date.now()}`;
const child = `
  import { installCrashLog } from ${JSON.stringify(pathToFileURL(path.join(here, 'logger.ts')).href)};
  installCrashLog();
  void (async () => { throw new Error(${JSON.stringify(marker)}); })();
  setTimeout(() => { console.log('still up'); process.exit(0); }, 300);
`;
const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', child], { encoding: 'utf-8', cwd: path.resolve(here, '..') });
assert.strictEqual(run.status, 0, `the process survives an unhandled rejection (status ${run.status}): ${run.stderr}`);
assert.match(run.stdout, /still up/);
const log = readFileSync(path.resolve(here, '../storage/logs', `${new Date().toISOString().slice(0, 10)}.log`), 'utf-8');
assert(log.includes(`[ERROR`) && log.includes(marker), 'the rejection is in the day log');
console.log('logger selfcheck ok');
