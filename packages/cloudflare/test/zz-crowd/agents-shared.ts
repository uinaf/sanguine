import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep, setImmediate } from "node:timers/promises";
import { openCore } from "../packages/core/src/core.ts";
import { defineCanvas, defineNode, field } from "../packages/core/src/define/define.ts";
import { openOn, openCopies } from "../packages/client/src/inside.ts";
import { openClient } from "../packages/client/src/client.ts";
import { openSqliteClients, openSqliteJournal } from "../packages/journal/src/sqlite.ts";
import { keepWithTimer, openRooms } from "../packages/room/src/rooms.ts";
import { openInnerTab } from "../packages/server/src/tab.ts";
const [objects, noteBytes] = [Number(process.argv[2]), Number(process.argv[3])];
const Task = defineNode("task", { fields: { title: field.string(), week: field.whole({ min: 0, max: 100 }), ...(noteBytes ? { note: field.string() } : {}) } as any, label: "title", size: { width: 194, height: 80 } } as any) as any;
const Plan = defineCanvas("street-party", { nodes: [Task] }) as any;
const module = await WebAssembly.compile(readFileSync(new URL("../blood/dist/core.wasm", import.meta.url)));
const copies = process.env.SHARED ? openCopies(Plan) : undefined; const real = WebAssembly.instantiate; const mems: WebAssembly.Memory[] = [];
(WebAssembly as any).instantiate = async (...a: [any, any]) => { const i: any = await (real as any)(...a); mems.push(i.exports.memory); return i; };
const MiB = 2 ** 20, db = new DatabaseSync(`${process.env.D}/c${process.pid}.db`);
db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON");
const journal = openSqliteJournal(db, () => crypto.randomUUID());
const clock = { now: Date.now, sleep: (ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }).then(() => {}, () => {}) };
const report = (e: any) => console.log("PROBLEM", e);
const rooms = openRooms({ journal, clients: openSqliteClients(db), clock, report, newId: () => crypto.randomUUID(), digest: (c: Uint8Array) => new Uint8Array(createHash('sha256').update(c).digest()), grantsHolds: true, newMark: () => crypto.getRandomValues(new Uint8Array(8)), nextTurn: () => setImmediate(),
  claims: keepWithTimer({ journal, clock, steady: () => performance.now(), newId: () => crypto.randomUUID(), address: "x", mayLiveAt: () => false }), openCore: () => openCore(module) } as any);
const open = async (name: string, agent = true) => { const t = await openOn(Plan, "street-party", { ...(agent && copies ? { copies } : {}), ...openInnerTab({ clock, report, openCore: () => openCore(module), join: (peer: any) => rooms.join("street-party", { ...peer, sender: agent ? { id: name, agent: { personId: "ann", run: 0 } } : { id: name } }) } as any) } as any); await Promise.race([t.loaded, sleep(60000).then(() => { throw new Error('not loaded ' + JSON.stringify(t.saveState())); })]); return t as any; };
const ann = await open("ann", false);
for (let i = 0; i < objects; i += 100) { const r = await ann.edit(Array.from({ length: 100 }, (_, k) => Task.create({ title: `Ask the neighbours ${i + k}`, week: 10, ...(noteBytes ? { note: `${i + k} `.padEnd(noteBytes, "abc ") } : {}) }, { x: (k % 5) * 206, y: (i + k) * 92 }))); if (r.status !== "saved") throw new Error(JSON.stringify(r)); }
const settle = async () => { for (let i = 0; i < 6; i++) { (globalThis as any).gc(); await sleep(60); } };
const now = async () => { await settle(); const m = process.memoryUsage(); return { heap: m.heapUsed / MiB, buffers: m.arrayBuffers / MiB, ext: m.external / MiB, wasm: mems.reduce((s, x) => s + x.buffer.byteLength, 0) / MiB }; };
const speed = async () => { const [first] = ann.list(Task); if (!first) return 0; const id = first.id; const c = process.cpuUsage(); for (let i = 0; i < 100; i++) await ann.edit(Task.update(ann.get(Task, id), { week: i % 90 + 1 })); const d = process.cpuUsage(c); return (d.user + d.system) / 1e5; };
await speed(); const one = await speed();
const a = await now(); const N = Number(process.argv[4] ?? 10), mode = process.argv[5] ?? "tab"; const kept: any[] = [];
for (let i = 0; i < N; i++) { if (mode === "client") { const c = await openClient(openInnerTab({ clock, report, openCore: () => openCore(module), join: (peer: any) => rooms.join("street-party", { ...peer, sender: { id: `agent${i}`, agent: { personId: "ann", run: 0 } } }) } as any) as any, () => {}); while (c.picture().objects.size !== objects || c.picture().connection !== "live") await sleep(5); kept.push(c); continue; }
  const t = await open(`agent${i}`); if (t.list(Task).length !== objects) throw new Error("not loaded"); kept.push(t); }
const b = await now(); await speed(); const ten = await speed();
const f = (x: number) => (x / N).toFixed(2);
console.log(`${mode} x${N}: ${objects} objects, note ${noteBytes}: per agent heap ${f(b.heap - a.heap)} buffers ${f(b.buffers - a.buffers)} external ${f(b.ext - a.ext)} core ${f(b.wasm - a.wasm)} MiB | room+ann: heap ${a.heap.toFixed(0)} ext ${a.ext.toFixed(0)} cores ${a.wasm.toFixed(1)} | cpu/edit ${one.toFixed(2)} ms with 0 agents, ${ten.toFixed(2)} with 10`);
console.log('  cores', mems.map((m) => (m.buffer.byteLength / MiB).toFixed(1)).join(' '), 'rss', (process.memoryUsage().rss / MiB).toFixed(0)); process.exit(0);
