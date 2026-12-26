import { readFileSync } from "node:fs";
import { ask, openCore, withWriters } from "../packages/core/src/core.ts";
import { create, decide, edit, set, stored, load } from "../packages/core/test/words.ts";
const module = await WebAssembly.compile(readFileSync(new URL("../blood/dist/core.wasm", import.meta.url)));
const real = WebAssembly.instantiate; let mem: WebAssembly.Memory;
(WebAssembly as any).instantiate = async (...a: [any, any]) => { const i: any = await (real as any)(...a); mem = i.exports.memory; return i; };
const room = await openCore(module), log: Uint8Array[] = [];
for (let i = 0; i < 100; i++) { const o: any = ask(room, decide(edit(`B${i + 1}/x`, "bob", Array.from({ length: 100 }, (_, k) => create(`card${i * 100 + k}`, { title: `Paint ${k}`, week: 10, x: 1, y: 2 }))))); log.push(...o.value.entries); ask(room, stored(log.length)); }
const one = await openCore(module); log.forEach((e, i) => ask(one, load(i, e)));
let number = 0;
const read = () => { const out: any[] = []; for (let page = 0; ; page++) { const o: any = ask(one, { case: "changes", value: { after: number, page } } as any); if (o.case !== "changes") throw new Error(JSON.stringify(o)); out.push(...withWriters(o.value)); if (!o.value.more) { number = o.value.number; return { whole: o.value.whole, objects: out }; } } };
const show = (ps: any[]) => { ask(one, { case: "preview", value: { proposals: ps.map((p) => ({ ...p, oldestOpenEdit: 1 })) } } as any); return read(); };
console.log("whole", read().objects.length);
const agents = Array.from({ length: 20 }, (_, a) => [edit(`A${a + 1}/x`, `agent${a}`, [set("card5", "week", 20 + a), set(`card${100 + a}`, "week", 30)])]);
const start = performance.now(); let wrong = 0, seen = 0; const R = 50;
for (let r = 0; r < R; r++) for (const [a, mine] of agents.entries()) { const mineView = show(mine); const back = show([]); const w = (v: any, id: string) => v.objects.find((o: any) => o.id === id)?.fields.find((f: any) => f.name === "week").value.kind.value; if (Number(w(mineView, "card5")) !== 20 + a || Number(w(mineView, `card${100 + a}`)) !== 30 || Number(w(back, "card5")) !== 10 || back.objects.length !== 2) wrong++; seen += mineView.objects.length; }
console.log(`wrong ${wrong} of ${R * 20}, objects read per turn ${seen / R / 20}, ${((performance.now() - start) / R / 20).toFixed(3)} ms for one agent, core ${(mem!.buffer.byteLength / 2 ** 20).toFixed(1)} MiB`);
