// @ts-nocheck
// long-log.ts ENTRIES LIMIT_MB [VIEWERS] : fills the log of an object without a limit, ends workerd, and opens the same object under the limit
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { build } from "vite";
import { WebSocket } from "ws";
import { ask as step, openCore } from "@sanguine.build/core";
import { decodeServerMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import { readBuilt } from "../../../../tools/built.ts";
import { thisCheckout } from "../../../../tools/checkout.ts";
import { installedTool, tools } from "../../../../tools/toolchain.ts";
const [total, limits, viewers] = [Number(process.argv[2]), process.argv[3].split(",").map(Number), Number(process.argv[4] ?? 0)], cards = 1000, clients = 20, canvas = "street-party";
const mb = (n) => (n / 2 ** 20).toFixed(1), say = (...a) => console.log(`[${total}]`, ...a), here = import.meta.dirname, dir = mkdtempSync(join(tmpdir(), "long-")), port = 20000 + Math.floor(Math.random() * 9000), inspect = port + 1, log = join(dir, "log");
const [{ output: [{ code }] }] = [await build({ configFile: false, logLevel: "error", root: here, ssr: { noExternal: true, target: "webworker" }, build: { write: false, minify: false, ssr: join(here, "long-worker.ts"), rolldownOptions: { external: [/\.wasm$/u, /^node:/u], output: { paths: (id) => (id.endsWith(".wasm") ? "./core.wasm" : id) } } } })].flat();
const wasm = await readBuilt("core"); mkdirSync(join(dir, "disk")); writeFileSync(join(dir, "worker.js"), code); writeFileSync(join(dir, "core.wasm"), wasm);
let child, died;
const start = async (limit) => { writeFileSync(join(dir, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main), (name = "disk", disk = (path = "disk", writable = true))], sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")]);
const main :Workerd.Worker = (modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "core.wasm", wasm = embed "core.wasm")], compatibilityDate = "2026-12-01", ${limit ? `limits = (memoryMb = ${limit}),` : ""}
  bindings = [(name = "CANVAS", durableObjectNamespace = "Canvas")], durableObjectNamespaces = [(className = "Canvas", uniqueKey = "canvas", enableSql = true)], durableObjectStorage = (localDisk = "disk"));`);
  writeFileSync(log, ""); const fd = openSync(log, "a"); died = undefined; const mine = spawn(join(installedTool(thisCheckout().root, tools.workerd), "bin/workerd"), ["serve", "--experimental", `--inspector-addr=127.0.0.1:${inspect}`, "config.capnp"], { cwd: dir, stdio: ["ignore", fd, fd] }); child = mine; mine.once("exit", (c, s) => { if (child === mine) died = `${c} ${s}`; });
  for (let i = 0; i < 300; i++) { const ok = await fetch(`http://127.0.0.1:${port}/none`).then((x) => x.ok, () => false); if (ok) return; await sleep(50); } throw new Error("no start " + readFileSync(log, "utf8")); };
const stop = async () => { const mine = child; child = undefined; const over = new Promise((r) => mine.once("exit", r)); mine.kill("SIGKILL"); await over; await sleep(300); };
process.once("exit", () => child?.kill("SIGKILL"));
// fill
const { create, decide, edit, set, stored } = await import("../../../core/test/words.ts");
await start(0); const core = await openCore(await WebAssembly.compile(wasm)); const numbers = Array(clients).fill(0); let head = 0, bytes = 0;
const post = async (path, body) => { const x = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", body }); const t = await x.text(); if (!x.ok) throw new Error(t); return t; };
await post("/claim");
while (head < total) { const list = []; const from = head; for (let g = 0; g < 16 && head < total; g++) { const at = head; const group = Array.from({ length: Math.min(256, total - at) }, (_, i) => { const n = at + i, who = n % clients, number = (numbers[who] += 1), card = `card-${n % cards}`; return edit(`${"ABCDEFGHIJKLMNOPQRST"[who]}${number}/x`, `person${who}`, n < cards ? [create(card, { x: n, y: n * 2, title: "Ask the neighbours", week: 10 }, "task")] : [set(card, "x", n), set(card, "y", n + 7)], Math.max(1, number - 20)); });
    const { value: { entries } } = step(core, decide(...group)); if (entries?.length !== group.length) throw new Error("not decided"); head += entries.length; step(core, stored(head)); list.push(...entries); }
  const all = new Uint8Array(list.reduce((s, e) => s + 4 + e.length, 0)), v = new DataView(all.buffer); let o = 0; for (const e of list) { v.setUint32(o, e.length); all.set(e, o + 4); o += 4 + e.length; bytes += e.length; } await post(`/fill?head=${from}`, all); }
const disk = Number(await post("/size")); say(`filled: entries ${mb(bytes)} MiB, ${(bytes / head).toFixed(0)} bytes each, database ${mb(disk)} MiB`); await stop();
// open
for (const limit of limits) { await start(limit); const [{ webSocketDebuggerUrl: at }] = await (await fetch(`http://127.0.0.1:${inspect}/json`)).json(); const ins = new WebSocket(at); await new Promise((r) => ins.once("open", r)); ins.on("error", () => {}); let n = 0; const waits = new Map(); ins.on("message", (d) => { const m = JSON.parse(d); waits.get(m.id)?.(m.result); }); const ask = (method) => new Promise((r) => { waits.set(++n, r); ins.send(JSON.stringify({ id: n, method })); setTimeout(() => r(undefined), 30000).unref(); });
  const heap = () => ask("Runtime.getHeapUsage"), rss = (what) => Number(readFileSync(`/proc/${child.pid}/status`, "utf8").match(new RegExp(`${what}:\\s+(\\d+)`))[1]) * 1024; writeFileSync(`/proc/${child.pid}/clear_refs`, "5"); const before = rss("VmRSS"), first = await heap();
  let js = 0, buffers = 0, both = 0, samples = 0, gap = 0, isOpening = true, last = performance.now(); const watch = (async () => { while (isOpening) { const h = await heap(); const t = performance.now(); gap = Math.max(gap, t - last); last = t; if (h) { samples++; js = Math.max(js, h.usedSize); buffers = Math.max(buffers, h.backingStorageSize); both = Math.max(both, h.usedSize + h.backingStorageSize); } await sleep(5); } })();
  const open = (name) => new Promise((ready) => { const t = performance.now(), ws = new WebSocket(`ws://127.0.0.1:${port}/sanguine/canvas/${canvas}?as=${name}`, { origin: `http://127.0.0.1:${port}` }), me = { position: 0, ws }; ws.binaryType = "arraybuffer"; const send = (kind) => ws.readyState === 1 && ws.send(encodeClientMessage({ oldestOpenEdit: 1, kind }).bytes); const beat = setInterval(() => send({ case: "ping", value: {} }), 10000);
    ws.on("open", () => send({ case: "hello", value: { protocol: Number(process.env.PROTOCOL), clientId: "", historyId: "", position: 0, page: crypto.getRandomValues(new Uint8Array(16)), pass: "" } }));
    ws.on("message", (d, b) => { if (!b) return; const { kind: k } = decodeServerMessage(new Uint8Array(d)).value; if (k.case === "mark") send({ case: "mark", value: k.value }); if (k.case === "welcome") { me.welcome = performance.now() - t; isOpening = false; } if (k.case === "reconnect") me.reason = k.value.reason; if (k.case === "entries") me.position = Number(k.value.after) + k.value.entries.length; if (k.case === "part" && k.value.offset + k.value.bytes.length === k.value.size) me.position = Number(k.value.position); if (me.position >= total && !me.full) { me.full = performance.now() - t; ready(me); } });
    ws.on("error", () => {}); ws.on("close", (c) => { clearInterval(beat); me.closed = c; ready(me); }); setTimeout(() => ready(me), 180000).unref(); });
  const ends = () => (readFileSync(log, "utf8").match(/Terminating Worker isolate/g) ?? []).length;
  const me = await open("ann"); isOpening = false; await watch; const peak = rss("VmHWM"); const how = `limit ${limit || "none"}`;
  say(`${how}: ${me.full ? `OPENED, welcome ${me.welcome.toFixed(0)} ms, all of it ${me.full.toFixed(0)} ms` : `DID NOT OPEN: closed ${me.closed}, welcome ${me.welcome?.toFixed(0)}, reason ${me.reason}, at entry ${me.position}`}; ended by the limit ${ends()}; until the welcome at most JavaScript ${mb(js)}, buffers ${mb(buffers)}, together ${mb(both)} (${samples} samples, longest gap ${gap.toFixed(0)} ms; ${mb(first?.usedSize ?? 0)} before), process ${mb(before)} to ${mb(peak)}`);
  if (me.full) { await ask("HeapProfiler.collectGarbage"); await ask("HeapProfiler.collectGarbage"); const h = await heap(), i = JSON.parse(await post("/info").catch((e) => JSON.stringify({ problem: String(e) }))); say(`${how}: afterwards JavaScript ${mb(h?.usedSize ?? 0)}, buffers ${mb(h?.backingStorageSize ?? 0)}, cores ${i.cores?.map(mb)}, process ${mb(rss("VmRSS"))}`);
    if (viewers) { const all = await Promise.all(Array.from({ length: viewers }, (_, k) => open(`v${k}`))); await ask("HeapProfiler.collectGarbage"); const g = await heap(); say(`${how}: ${viewers} viewers: ${all.filter((v) => v.full && v.closed === undefined).length} have all of it, last after ${Math.max(...all.map((v) => v.full ?? 0)).toFixed(0)} ms, closed ${all.filter((v) => v.closed).length}, ended by the limit ${ends()}; JavaScript ${mb(g?.usedSize ?? 0)}, buffers ${mb(g?.backingStorageSize ?? 0)}`); } }
  else { const again = await open("bob"); say(`${how}: a second try: ${again.full ? "OPENED" : `did not open, closed ${again.closed}`}; ended by the limit ${ends()}; log: ${readFileSync(log, "utf8").split("\n").filter((l) => /rror|erminat/.test(l)).slice(-2).join(" / ").slice(0, 400)}`); }
  if (died) say("workerd died", died); ins.close(); await stop(); }
rmSync(dir, { recursive: true }); process.exit(0);
