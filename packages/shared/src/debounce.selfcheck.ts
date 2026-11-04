// Check for the leading-edge debounce — `npx tsx src/debounce.selfcheck.ts` from packages/shared.
import { debounce } from "./debounce.ts";

const equal = (a: number, b: number, m: string) => { if (a !== b) throw new Error(`${m}: ${a} !== ${b}`); };
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
let n = 0;
const f = debounce(() => n++, 50);
f(); f(); f();
equal(n, 1, "first fires, the rest are dropped");
await wait(30); f();
equal(n, 1, "still inside the window, which that call restarted");
await wait(60); f();
equal(n, 2, "after a quiet spell it fires again");
console.log("debounce selfcheck OK");
