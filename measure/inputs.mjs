// node measure/inputs.mjs <base.wasm> <folder>: writes the inputs of every run, and checks the answers
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { ask, openCore } from "../packages/core/src/core.ts";
import { encodeCoreInput, decodeEntry } from "../proto/gen/v1.ts";
const [, , wasm, folder] = process.argv; mkdirSync(folder, { recursive: true });
const module = await WebAssembly.compile(readFileSync(wasm));
const id = (i) => `obj_${String(i).padStart(6, "0")}_k3x9`; // 15 bytes
const CLIENTS = 8;
const whole = (n) => ({ kind: { case: "whole", value: n } }); const text = (t) => ({ kind: { case: "text", value: t } });
const fieldsOf = (i) => [["x", whole(i * 640)], ["y", whole(i * 320)], ["width", whole(12800)], ["height", whole(6400)], ["color", text("yellow")], ["text", text("A note with a few words in it")], ["parent", text("page_1")], ["order", text(`a${i}V`)]].map(([name, value]) => ({ name, value }));
let rnd = 7; const next = (n) => { rnd = (Math.imul(rnd, 1103515245) + 12345) >>> 0; return Math.floor((rnd / 2 ** 32) * n); };
const makers = {
  move: (count) => { const o = id(next(count)); return ["x", "y"].map((name) => ({ kind: { case: "setField", value: { objectId: o, field: { name, value: whole(next(1e6)) } } } })); },
  text: (count) => [{ kind: { case: "setField", value: { objectId: id(next(count)), field: { name: "text", value: text("Words that someone typed. ".repeat(8)) } } } }],
  create: (count, n) => [{ kind: { case: "create", value: { objectId: id(count + n), type: "note", fields: fieldsOf(n) } } }],
};
const enc = (kind) => { const r = encodeCoreInput({ kind }); if (!r.ok) throw new Error(JSON.stringify(r)); return r.bytes; };
const save = (name, list) => { const parts = []; for (const b of list) { const h = Buffer.alloc(4); h.writeUInt32LE(b.length); parts.push(h, b); } writeFileSync(join(folder, name), Buffer.concat(parts)); };
for (const objects of [400, 10000]) for (const what of Object.keys(makers)) for (const size of [1, 64]) {
  const core = await openCore(module); const setup = [], inputs = []; let head = 0; const numbers = Array(CLIENTS).fill(0); let total = 0, entries = 0;
  const give = (kind, list) => { list.push(enc(kind)); return ask(core, kind); };
  const group = (edits, list) => {
    const proposals = edits.map((changes) => { const c = next(CLIENTS); numbers[c] += 1; const digest = new Uint8Array(32); for (let i = 0; i < 32; i++) digest[i] = next(256); return { author: { id: `user_${c}_a1b2c3` }, oldestOpenEdit: numbers[c], edit: { clientId: `client_${c}_9f8e7d6c`, number: numbers[c], digest, changes } }; });
    const a = give({ case: "decide", value: { proposals } }, list); if (a.case !== "toStore" || a.value.entries.length !== edits.length) throw new Error(JSON.stringify(a).slice(0, 300));
    if (list === inputs) { entries += a.value.entries.length; for (const e of a.value.entries) total += e.length; }
    head += edits.length; const b = give({ case: "stored", value: { head } }, list); if (b.case !== "released" || b.value.answers.length !== edits.length) throw new Error(b.case);
  };
  for (let i = 0; i < objects; i += 100) group(Array.from({ length: 100 }, (_, k) => [{ kind: { case: "create", value: { objectId: id(i + k), type: "note", fields: fieldsOf(i + k) } } }]), setup);
  const edits = 12800; for (let i = 0; i < edits; i += size) group(Array.from({ length: size }, (_, k) => makers[what](objects, i + k)), inputs);
  save(`${what}-${objects}-${size}.setup`, setup); save(`${what}-${objects}-${size}.run`, inputs);
  if (size === 1 && objects === 400) console.log(what, "input", inputs[0].length, "B, entry", Math.round(total / entries), "B");
}
