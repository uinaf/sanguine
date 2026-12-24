// node measure/wasm.mjs <variants> <inputs> <rounds>
import { readFileSync, readdirSync } from "node:fs"; import { createHash } from "node:crypto";
const [, , dir, folder, rounds, , pick = ""] = process.argv;
const read = (f) => { const b = readFileSync(f), out = []; for (let at = 0; at < b.length;) { const n = b.readUInt32LE(at); out.push(b.subarray(at + 4, at + 4 + n)); at += 4 + n; } return out; };
const names = readdirSync(dir).filter((f) => f.endsWith(".wasm")).map((f) => f.slice(0, -5)).filter((n) => !process.env.SHOW || process.env.SHOW.includes(n[0])).sort();
const modules = Object.fromEntries(names.map((n) => [n, new WebAssembly.Module(readFileSync(`${dir}/${n}.wasm`))]));
const once = (name, setup, inputs) => {
  const c = new WebAssembly.Instance(modules[name], {}).exports; c.__wasm_call_ctors(); const canvas = c.sanguine_open(); const hash = createHash("sha256");
  const give = (input) => { const at = Number(c.blood_alloc(input.length, 16)) >>> 0; new Uint8Array(c.memory.buffer).set(input, at); const t = performance.now(); const n = c.sanguine_step(canvas, at, input.length) >>> 0; const d = performance.now() - t; c.blood_free(at, input.length); const o = Number(c.blood_alloc(Math.max(n, 1), 16)) >>> 0; c.sanguine_output(canvas, o, n); hash.update(new Uint8Array(c.memory.buffer, o, n)); c.blood_free(o, Math.max(n, 1)); return d; };
  for (const i of setup) give(i); let decide = 0, stored = 0; for (let i = 0; i < inputs.length; i += 2) { decide += give(inputs[i]); stored += give(inputs[i + 1]); }
  return { decide, stored, hash: hash.digest("hex") };
};
for (const f of readdirSync(folder).filter((f) => f.endsWith(".run") && f.includes(pick)).sort()) {
  const w = f.slice(0, -4), setup = read(`${folder}/${w}.setup`), inputs = read(`${folder}/${f}`); let hash;
  for (const n of names) once(n, setup, inputs);
  for (let r = 0; r < Number(rounds); r += 1) for (const n of r % 2 ? [...names].reverse() : names) { const o = once(n, setup, inputs); hash ??= o.hash; if (hash !== o.hash) throw new Error(`${w} ${n}: other outputs`); console.log(["wasm", w, n, r, o.decide.toFixed(3), o.stored.toFixed(3)].join("\t")); }
}
