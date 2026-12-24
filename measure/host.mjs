// What the TypeScript side of `ask` takes for the same messages
import { readFileSync, readdirSync } from "node:fs"; import { openCore } from "../packages/core/src/core.ts"; import { decodeCoreInput, decodeCoreOutput, encodeCoreInput } from "../proto/gen/v1.ts";
const [, , wasm, folder] = process.argv; const read = (f) => { const b = readFileSync(f), out = []; for (let at = 0; at < b.length;) { const n = b.readUInt32LE(at); out.push(new Uint8Array(b.subarray(at + 4, at + 4 + n))); at += 4 + n; } return out; };
const module = new WebAssembly.Module(readFileSync(wasm));
for (const w of ["move-400-1", "move-400-64"]) { const core = await openCore(module); for (const i of read(`${folder}/${w}.setup`)) core.step(i); const inputs = read(`${folder}/${w}.run`); const outs = inputs.map((i) => core.step(i)); const values = inputs.map((i) => decodeCoreInput(i).value); const ms = [];
  for (let r = 0; r < 8; r++) { let t = performance.now(); for (const v of values) encodeCoreInput(v); const e = performance.now() - t; t = performance.now(); for (const o of outs) decodeCoreOutput(o); ms.push([e, performance.now() - t]); }
  const med = (k) => ms.slice(3).map((m) => m[k]).sort((a, b) => a - b)[2]; console.log("host", w, (med(0) / 12.8).toFixed(2), (med(1) / 12.8).toFixed(2), "us per edit: encode input, decode output"); }
