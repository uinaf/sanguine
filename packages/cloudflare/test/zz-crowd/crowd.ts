// @ts-nocheck
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createHash } from "node:crypto";
import { build } from "vite";
import { WebSocket } from "ws";
import { decodeClientMessage, decodeServerMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { openOn } from "../../../client/src/inside.ts";
import { newTab } from "../../../testing/src/tab.ts";
import { readBuilt } from "../../../../tools/built.ts";
import { thisCheckout } from "../../../../tools/checkout.ts";
import { installedTool, tools } from "../../../../tools/toolchain.ts";
import { Plan, Task } from "../../../../examples/main-demo/plan.ts";
const [cards, where, limit, seconds, people, viewers] = [Number(process.argv[2]), process.argv[3], Number(process.argv[4]), Number(process.argv[5] ?? 60), Number(process.argv[6] ?? 50), Number(process.argv[7] ?? 200)];
const dragEvery = Number(process.argv[8] ?? 0);
const MiB = 2 ** 20, mb = (n) => (n / MiB).toFixed(1), port = 20000 + Math.floor(Math.random() * 9000), inspect = port + 1;
const began0 = Date.now(), say = (...a) => console.log(`${((Date.now() - began0) / 1000).toFixed(0)} s [${cards} ${where} limit ${limit || "none"}]`, ...a);
const built = [await build({ configFile: false, logLevel: "error", root: import.meta.dirname, ssr: { noExternal: true, target: "webworker" }, build: { write: false, minify: false, ssr: join(import.meta.dirname, "worker.ts"), rolldownOptions: { external: [/\.wasm$/u, /^node:/u], output: { paths: (id) => (id.endsWith(".wasm") ? "./core.wasm" : id) } } } })].flat()[0].output[0].code;
const dir = mkdtempSync(join(tmpdir(), "crowd-")); mkdirSync(join(dir, "disk")); writeFileSync(join(dir, "worker.js"), built); writeFileSync(join(dir, "core.wasm"), await readBuilt("core"));
writeFileSync(join(dir, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main), (name = "disk", disk = (path = "disk", writable = true))], sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")]);
const main :Workerd.Worker = (modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "core.wasm", wasm = embed "core.wasm")], compatibilityDate = "2026-12-01", ${limit ? `limits = (memoryMb = ${limit}),` : ""}
  bindings = [(name = "CANVAS", durableObjectNamespace = "Canvas")], durableObjectNamespaces = [(className = "Canvas", uniqueKey = "canvas", enableSql = true)], durableObjectStorage = (localDisk = "disk"));`);
const log = join(dir, "log"), fd = openSync(log, "a");
const child = spawn(join(installedTool(thisCheckout().root, tools.workerd), "bin/workerd"), ["serve", "--experimental", `--inspector-addr=127.0.0.1:${inspect}`, "config.capnp"], { cwd: dir, stdio: ["ignore", fd, fd] });
let died = null; child.once("exit", (code, signal) => { died = `${code} ${signal}`; }); process.once("exit", () => child.kill("SIGKILL"));
const info = async () => { try { return await (await fetch(`http://127.0.0.1:${port}/info`, { signal: AbortSignal.timeout(20000) })).json(); } catch (e) { return { problem: String(e.cause ?? e) }; } };
for (let i = 0; i < 200 && (await info()).problem && !died; i++) await sleep(50);
if (died) { say("no start", died, readFileSync(log, "utf8")); process.exit(1); }
let ask;
const inspector = async () => { const [{ webSocketDebuggerUrl: at }] = (await (await fetch(`http://127.0.0.1:${inspect}/json`)).json()); const ws = new WebSocket(at); await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); }); let n = 0; const waits = new Map(); ws.on("message", (d) => { const m = JSON.parse(d); waits.get(m.id)?.(m); }); ws.on("error", () => {}); return (method) => new Promise((r) => { const id = ++n; waits.set(id, r); ws.send(JSON.stringify({ id, method })); setTimeout(() => r({ problem: "no answer" }), 30000).unref(); }); };
const measure = async (what, gc = true) => {
  try { ask ??= await inspector(); if (gc) { await ask("HeapProfiler.collectGarbage"); await ask("HeapProfiler.collectGarbage"); } const { result: h, error, problem } = await ask("Runtime.getHeapUsage"); const i = await info(); const c = i.cores ?? [], rss = readFileSync(`/proc/${child.pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)?.[1];
    const core = c.reduce((a, b) => a + b, 0); say(`${what}: JavaScript ${h ? mb(h.usedSize) : JSON.stringify(error ?? problem)} of ${h ? mb(h.totalSize) : "?"}, buffers ${mb(h?.backingStorageSize ?? 0)}, cores ${c.length} = ${mb(core)} (largest ${mb(Math.max(0, ...c))}), process ${mb(rss * 1024)} MiB, log ${mb(i.disk ?? 0)} on disk, isolate ${i.isolate}, objects ${i.objects}${i.problem ?? ""}`); return { js: h?.usedSize, core, n: c.length, isolate: i.isolate, buffers: h?.backingStorageSize, info: i };
  } catch (e) { ask = undefined; say(`${what}: cannot measure: ${e.cause ?? e}`); return {}; }
};
const named = new Set(), all = [], shut = [], t0 = Date.now(); const closed = (name, code, why) => shut.push(`${name} ${code} ${why} at ${((Date.now() - t0) / 1000).toFixed(0)} s`);
const enter = async (name) => {
  const me = { name, closes: 0, reasons: {}, problems: [], saved: 0, other: {}, times: [], ids: new Set() }; all.push(me);
  const tab = newTab(() => `http://127.0.0.1:${port}`, Plan.name);
  me.canvas = await openOn(Plan, Plan.name, { ...tab, report: (e) => me.problems.push(String(e.cause ?? e)), connect: (on) => { const ws = new WebSocket(`ws://127.0.0.1:${port}/sanguine/canvas/${Plan.name}?as=${name}`, { origin: `http://127.0.0.1:${port}` }); ws.binaryType = "arraybuffer"; ws.on("open", on.opened); ws.on("error", () => {}); ws.on("close", (c, w) => { closed(name, c, w); me.closes++; on.closed(); });
    ws.on("message", (d, b) => { if (!b) { if (String(Buffer.from(d)) !== quietAnswer) throw new Error("an odd answer"); return on.answered(); } const x = new Uint8Array(d); me.heard = performance.now(); if (x.length < 40) { const m = decodeServerMessage(x); if (m.ok && m.value.kind.case === "reconnect") me.reasons[m.value.kind.value.reason] = (me.reasons[m.value.kind.value.reason] ?? 0) + 1; } on.received(x); });
    me.ws = ws; return { send: (m) => { if (dragEvery) { const x = decodeClientMessage(new Uint8Array(m)); if (x.ok && x.value.kind.case === "edit") me.next = Number(x.value.kind.value.number) + 1; } ws.send(m); }, ask: () => ws.send(quietQuestion), close: () => ws.close() }; } });
  await Promise.race([me.canvas.loaded, sleep(120000).then(() => { throw new Error(`${name} never came in`); })]); return me;
};
const view = (name) => new Promise((ready) => {
  const me = { name, viewer: true, closes: 0, position: 0, reasons: {}, drags: 0, stop: false }; all.push(me); const page = crypto.getRandomValues(new Uint8Array(16)); let clientId = "", historyId = "";
  const dial = () => { const ws = new WebSocket(`ws://127.0.0.1:${port}/sanguine/canvas/${Plan.name}?as=${name}`, { origin: `http://127.0.0.1:${port}` }); ws.binaryType = "arraybuffer"; const send = (kind) => { const m = encodeClientMessage({ oldestOpenEdit: 1, kind }); if (!m.ok) throw new Error(JSON.stringify(m)); if (ws.readyState === 1) ws.send(m.bytes); };
    const beat = setInterval(() => send({ case: "ping", value: {} }), 15000);
    ws.on("open", () => send({ case: "hello", value: { protocol: PROTOCOL, clientId, historyId, position: me.position, page, pass: "" } }));
    ws.on("message", (d, b) => { if (!b) return; const m = decodeServerMessage(new Uint8Array(d)); if (!m.ok) { me.broken = JSON.stringify(m); return; } const k = m.value.kind; if (k.case === "mark") send({ case: "mark", value: k.value }); if (k.case === "welcome") { ({ clientId, historyId } = k.value); me.live = true; ready(me); } if (k.case === "entries" && name === "v0") for (const bytes of k.value.entries) for (const [found] of new TextDecoder("latin1").decode(bytes).matchAll(/agent \d+ of [0-9a-f]{8} edit \d+/g)) named.add(found);
      if (k.case === "entries") me.position = Number(k.value.after) + k.value.entries.length; if (k.case === "part" && k.value.offset + k.value.bytes.length === k.value.size) me.position = Number(k.value.position); if (k.case === "drag") me.drags++; if (k.case === "reconnect") me.reasons[k.value.reason] = (me.reasons[k.value.reason] ?? 0) + 1; });
    ws.on("error", () => {}); ws.on("close", (c, w) => { closed(name, c, w); clearInterval(beat); me.live = false; me.closes++; if (!me.stop) setTimeout(dial, 500 + Math.random() * 2500); }); };
  dial();
});
const PROTOCOL = Number(process.env.PROTOCOL);
const start = await measure("empty");
const ann = await enter("ann");
for (let i = 0; i < cards; i += 100) { const r = await ann.canvas.edit(Array.from({ length: 100 }, (_, k) => Task.create({ title: `Ask the neighbours ${i + k}`, week: 10 }, { x: (k % 5) * 206, y: (i + k) * 92 }))); if (r.status !== "saved") throw new Error(JSON.stringify(r)); }
const filled = await measure("cards made, one page");
const crowd = [ann]; for (let i = 1; i < people; i += 10) crowd.push(...await Promise.all(Array.from({ length: Math.min(10, people - i) }, (_, k) => enter(`p${i + k}`))));
for (let i = 0; i < viewers; i += 20) await Promise.all(Array.from({ length: 20 }, (_, k) => view(`v${i + k}`)));
const quiet = await measure(`${people} people and ${viewers} viewers, nobody works`);
let isOver = false; const lag = []; let last = performance.now(); const tick = setInterval(() => { const n = performance.now(); lag.push(n - last - 50); last = n; }, 50);
const work = async (me, n, everyMs) => { const ids = me.canvas.list(Task).map(({ id }) => id); await sleep(Math.random() * everyMs); for (let i = 0; !isOver; i++) { const card = me.canvas.get(Task, ids[(n * 197 + i * 31) % ids.length]); const t = performance.now(); const wait = me.canvas.edit(Task.update(card, { week: 10 + ((card.week - 9) % 40) })); me.open = (me.open ?? 0) + 1; wait.then((r) => { me.open--; if (r.status === "saved") { me.saved++; me.times.push(performance.now() - t); } else me.other[r.status] = (me.other[r.status] ?? 0) + 1; }, (e) => { me.open--; me.other[String(e)] = (me.other[String(e)] ?? 0) + 1; }); await Promise.race([wait.catch(() => {}), sleep(20000)]); await sleep(everyMs); } };
let dragsSent = 0;
const drag = async (me, n) => { me.drags = true; const count = n === 0 ? 32 : 1 + (n % 5), ids = me.canvas.list(Task).map(({ id }) => id); await sleep(Math.random() * 2000);
  for (let i = 0; !isOver; i++) { const mine = Array.from({ length: count }, (_, k) => ids[(n * 40 + k + i * 7) % ids.length]); let at = 0; const began = Date.now(); let next = performance.now();
    while (Date.now() - began < 3000 && !isOver) { at++; for (const objectId of mine) { const m = encodeClientMessage({ oldestOpenEdit: me.next ?? 1, kind: { case: "drag", value: { objectId, nextEdit: me.next ?? 1, fields: [{ name: "x", value: { kind: { case: "whole", value: at * 224 } } }, { name: "y", value: { kind: { case: "whole", value: at * 160 } } }] } } }); if (!m.ok) throw new Error(JSON.stringify(m)); if (me.ws.readyState === 1) { me.ws.send(m.bytes); dragsSent++; } } next += dragEvery; await sleep(Math.max(0, next - performance.now())); }
    const t = performance.now(); const wait = me.canvas.edit(mine.map((id) => Task.move(me.canvas.get(Task, id), { x: at * 3.5, y: at * 2.5 }))); me.open = (me.open ?? 0) + 1; await wait.then((x) => { if (x.status === "saved") { me.saved++; me.times.push(performance.now() - t); } else me.other[x.status] = (me.other[x.status] ?? 0) + 1; }, (e) => { me.other[String(e)] = (me.other[String(e)] ?? 0) + 1; }); me.open--; await sleep(1000); } };
if (process.env.WATCH) { const { readdirSync } = await import("node:fs"); const cpu = () => Math.max(...readdirSync(`/proc/${child.pid}/task`).map((t) => { const f = readFileSync(`/proc/${child.pid}/task/${t}/stat`, "utf8"), q = f.slice(f.lastIndexOf(")") + 2).split(" "); return Number(q[11]) + Number(q[12]); })); let before = cpu(), at = performance.now(), quiet = [], pongs = [], asked = 0, pinged = 0, seen;
  const hook = () => { if (ann.ws === seen) return; seen = ann.ws; asked = pinged = 0; const mine = ann.ws; mine.on("message", (d, b) => { if (!b) { if (asked) quiet.push(performance.now() - asked); asked = 0; } else if (d.length < 40 && decodeServerMessage(new Uint8Array(d)).value?.kind.case === "pong") { if (pinged) pongs.push(performance.now() - pinged); pinged = 0; } }); mine.on("close", (c) => say(`ann closed ${c}: host question open ${asked ? (performance.now() - asked).toFixed(0) : "none"}, room question open ${pinged ? (performance.now() - pinged).toFixed(0) : "none"}, last message ${(performance.now() - ann.heard).toFixed(0)} ms ago, edits open ${ann.open}, unsent bytes ${mine.bufferedAmount}`)); };
  setInterval(() => { hook(); if (ann.ws.readyState !== 1) return; if (!asked) { asked = performance.now(); ann.ws.send(quietQuestion); } if (!pinged) { pinged = performance.now(); ann.ws.send(encodeClientMessage({ oldestOpenEdit: ann.next ?? 1, kind: { case: "ping", value: {} } }).bytes); } }, 250);
  setInterval(() => { const now = cpu(), t = performance.now(), max = (l) => (l.length ? Math.max(...l.splice(0)).toFixed(0) : "-"); say(`WATCH server ${(((now - before) * 1000) / (t - at)).toFixed(0)}%, ann: host answers in at most ${max(quiet)}, open ${asked ? (t - asked).toFixed(0) : 0}, room ${max(pongs)}, open ${pinged ? (t - pinged).toFixed(0) : 0}, unsent ${ann.ws.bufferedAmount}, seen by a viewer ${all.find((m) => m.viewer)?.drags}`); before = now; at = t; }, 5000); }
const jobs = crowd.map((me, n) => (dragEvery && n % 2 === 0 ? drag(me, n) : work(me, n, 5000)));
const report = (what) => { const of = (list) => { const t = list.flatMap((m) => m.times ?? []).sort((a, b) => a - b), at = (p) => t[Math.floor(t.length * p)]?.toFixed(0); return `${t.length} edits saved, ms half ${at(0.5)} 95% ${at(0.95)} 99% ${at(0.99)} longest ${t.at(-1)?.toFixed(0)}`; }; lag.sort((a, b) => a - b); say(`${what}: ${of(all.filter((m) => !m.drags))}${dragEvery ? `; people who drag: ${of(all.filter((m) => m.drags))}; drags sent ${dragsSent}, seen by a viewer ${all.find((m) => m.viewer)?.drags}` : ""}; this driver was late by ms 95% ${lag[Math.floor(lag.length * 0.95)]?.toFixed(0)} longest ${lag.at(-1)?.toFixed(0)}; closes ${all.reduce((s, m) => s + m.closes, 0)}, pages with a close ${all.filter((m) => m.closes).length}, reasons ${JSON.stringify(all.flatMap((m) => Object.entries(m.reasons)).reduce((o, [k, v]) => ({ ...o, [k]: (o[k] ?? 0) + v }), {}))}, not saved ${JSON.stringify(all.flatMap((m) => Object.entries(m.other ?? {})).reduce((o, [k, v]) => ({ ...o, [k]: (o[k] ?? 0) + v }), {}))}, problems ${JSON.stringify([...new Set(all.flatMap((m) => m.problems ?? []))].slice(0, 4))}, broken ${all.filter((m) => m.broken).length}; first closes ${shut.slice(0, 5).join(", ")}`); };
await sleep(15000); const busy = await measure("people work, no agents"); report("before agents");
if (where === "in") for (let n = 0; n < 20; n++) { const r = await fetch(`http://127.0.0.1:${port}/sanguine/agents/${encodeURIComponent(`Agent ${n}`)}?as=ann`, { method: "POST", headers: { origin: `http://127.0.0.1:${port}` }, signal: AbortSignal.timeout(20000) }).then((x) => x.status, (e) => String(e.cause ?? e)); if (r !== 202) say(`agent ${n}: ${r}`); if ([0, 4, 9, 14].includes(n)) { await sleep(3000); await measure(`${n + 1} agents inside`); } else await sleep(400); if (died) break; }
else for (let i = 0; i < 20; i += 5) (await Promise.all(Array.from({ length: 5 }, (_, k) => enter(`agent${i + k}`)))).forEach((me, k) => jobs.push(work(me, 100 + i + k, 1000)));
await sleep(5000); const packed = await measure(`20 agents ${where}`);
const till = Date.now() + seconds * 1000; let worst = 0, most = 0, other = 0; while (Date.now() < till && !died) { await sleep(5000); const i = await info(); most = Math.max(most, (i.cores ?? []).reduce((a, b) => a + b, 0)); if (i.isolate !== filled.isolate && ++other < 4) say("another isolate now", i.isolate ?? i.problem); if (ask) { const { result: h } = await ask("Runtime.getHeapUsage"); worst = Math.max(worst, h?.usedSize ?? 0); } }
say(`most seen while they work: JavaScript ${mb(worst)} (not collected), cores ${mb(most)} MiB`); const end = await measure("at the end, all still there"); report("whole run");
isOver = true; await fetch(`http://127.0.0.1:${port}/info?stop`).catch(() => {}); clearInterval(tick); if (died) say("workerd died", died);
await Promise.race([Promise.all(jobs), sleep(40000)]); await sleep(4000);
const last2 = await info(); say("agents inside:", JSON.stringify(last2.edits));
const shot = (me) => createHash("sha256").update(JSON.stringify(me.canvas.list(Task).map(({ id, week, title }) => [id, week, title]).sort())).digest("hex").slice(0, 8);
for (let i = 0; i < 20 && new Set(all.filter((m) => m.canvas).map(shot)).size > 1; i++) await sleep(2000);
const pos = all.filter((m) => m.viewer).map((m) => m.position); let fresh; try { fresh = shot(await enter("fresh")); } catch (e) { fresh = String(e); }
say(`end: canvases of pages ${JSON.stringify([...new Set(all.filter((m) => m.canvas && m.name !== "fresh").map(shot))])}, a fresh page ${fresh}; the object saved ${last2.edits?.saved} of its agents; viewers at ${Math.min(...pos)} to ${Math.max(...pos)}, live ${all.filter((m) => m.viewer && m.live).length}; edits still open ${all.reduce((s, m) => s + (m.open ?? 0), 0)}`);
if (packed.js && busy.js) say(`one agent ${where}: JavaScript ${mb((packed.js - busy.js) / 20)}, cores ${mb((packed.core - busy.core) / 20)} MiB`);
say("log of workerd:", readFileSync(log, "utf8").split("\n").filter((l) => l && !/SAVED|started on/.test(l)).map((l) => l.slice(0, 220)).slice(-6).join("\n   ") || "empty"); const lines = readFileSync(log, "utf8"), told = [...lines.matchAll(/SAVED (.*?)\./g)].map((m) => m[1]), lost = told.filter((x) => !named.has(x)); say(`agent edits: confirmed ${told.length}, in the log ${named.size}, confirmed but not in the log ${lost.length} ${lost.slice(0, 3)}; ended by the memory limit ${(lines.match(/Terminating Worker isolate/g) ?? []).length} times`);
say(died || last2.isolate !== filled.isolate ? "FELL" : "HELD"); process.exit(0);
