// @ts-nocheck
// late.ts CARDS cf|node [phaseSeconds]   |   late.ts probe PORT
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";
import { decodeServerMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import { quietQuestion } from "@sanguine.build/proto/quiet";
import { openOn } from "../../../client/src/inside.ts";
import { newTab } from "../../../testing/src/tab.ts";
import { Plan, Task } from "../../../../examples/main-demo/plan.ts";
const url = (port, name) => `ws://localhost:${port}/sanguine/canvas/${Plan.name}${process.env.HOSTED === "node" ? "" : `?as=${name}`}`;
const enter = async (port, name, me = {}) => { const tab = newTab(() => `http://localhost:${port}`, Plan.name); me.closes = 0;
  me.canvas = await openOn(Plan, Plan.name, { ...tab, report: (e) => console.log("PROBLEM", name, String(e.cause ?? e)), connect: (on) => { const ws = new WebSocket(url(port, name), { origin: `http://localhost:${port}` }); ws.binaryType = "arraybuffer"; ws.on("open", on.opened); ws.on("error", () => {}); ws.on("close", (c) => { me.closes++; console.log("CLOSED", name, c); on.closed(); }); ws.on("message", (d, b) => { if (!b) return on.answered(); me.received = performance.now(); on.received(new Uint8Array(d)); }); return { send: (m) => { me.sent = performance.now(); ws.send(m); }, ask: () => ws.send(quietQuestion), close: () => ws.close() }; } });
  await me.canvas.loaded; return me; };
if (process.argv[2] === "probe") {
  const me = await enter(Number(process.argv[3]), "probe"); const { id } = me.canvas.list(Task).at(-1); console.log("READY");
  for (let i = 0; ; i++) { const at = Date.now(), t = performance.now(); const done = me.canvas.edit(Task.update(me.canvas.get(Task, id), { week: 10 + (i % 40) })); while (!(me.sent >= t)) await new Promise((r) => setImmediate(r)); const sent = me.sent; const r = await done; const end = performance.now(); console.log("EDIT " + JSON.stringify([at, r.status, sent - t, me.received - sent, end - me.received, end - t])); await sleep(Math.max(50, 250 - (end - t))); }
}
process.env.HOSTED = process.argv[3];
const [cards, host, seconds] = [Number(process.argv[2]), process.argv[3], Number(process.argv[4] ?? 20)], port = 20000 + Math.floor(Math.random() * 9000), inspect = port + 1, here = import.meta.dirname;
const say = (...a) => console.log(`[${cards} ${host}]`, ...a), dir = mkdtempSync(join(tmpdir(), "late-")), fd = openSync(join(dir, "log"), "a");
let program;
if (host === "cf") {
  const { build } = await import("vite"), { readBuilt } = await import("../../../../tools/built.ts"), { thisCheckout } = await import("../../../../tools/checkout.ts"), { installedTool, tools } = await import("../../../../tools/toolchain.ts");
  const built = [await build({ configFile: false, logLevel: "error", root: here, ssr: { noExternal: true, target: "webworker" }, build: { write: false, minify: false, ssr: join(here, "worker.ts"), rolldownOptions: { external: [/\.wasm$/u, /^node:/u], output: { paths: (id) => (id.endsWith(".wasm") ? "./core.wasm" : id) } } } })].flat()[0].output[0].code;
  mkdirSync(join(dir, "disk")); writeFileSync(join(dir, "worker.js"), built); writeFileSync(join(dir, "core.wasm"), await readBuilt("core"));
  writeFileSync(join(dir, "config.capnp"), `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (services = [(name = "main", worker = .main), (name = "disk", disk = (path = "disk", writable = true))], sockets = [(name = "http", address = "127.0.0.1:${port}", http = (), service = "main")]);
const main :Workerd.Worker = (modules = [(name = "worker.js", esModule = embed "worker.js"), (name = "core.wasm", wasm = embed "core.wasm")], compatibilityDate = "2026-12-01", limits = (memoryMb = 128),
  bindings = [(name = "CANVAS", durableObjectNamespace = "Canvas")], durableObjectNamespaces = [(className = "Canvas", uniqueKey = "canvas", enableSql = true)], durableObjectStorage = (localDisk = "disk"));`);
  program = [join(installedTool(thisCheckout().root, tools.workerd), "bin/workerd"), "serve", "--experimental", `--inspector-addr=127.0.0.1:${inspect}`, "config.capnp"];
} else program = [process.execPath, "--no-warnings", `--inspect=127.0.0.1:${inspect}`, join(here, "node-app.ts"), `${port}`, join(dir, "canvas.db")];
const child = spawn("taskset", ["-c", "0,1", ...program], { cwd: dir, stdio: ["ignore", fd, fd] }); let probe; process.once("exit", () => { child.kill("SIGKILL"); probe?.kill("SIGKILL"); });
const up = async () => { for (let i = 0; i < 400; i++) { const ok = await new Promise((r) => { const ws = new WebSocket(url(port, "x"), { origin: `http://localhost:${port}` }); ws.once("open", () => { ws.close(); r(true); }); ws.once("error", () => r(false)); }); if (ok) return; await sleep(100); } throw new Error("no start: " + readFileSync(join(dir, "log"), "utf8")); };
await up();
const ann = await enter(port, "ann"); for (let i = 0; i < cards; i += 100) { const r = await ann.canvas.edit(Array.from({ length: 100 }, (_, k) => Task.create({ title: `Ask the neighbours ${i + k}`, week: 10 }, { x: (k % 5) * 206, y: (i + k) * 92 }))); if (r.status !== "saved") throw new Error(JSON.stringify(r)); }
const group = async (names) => { const all = []; for (let i = 0; i < names.length; i += 10) all.push(...await Promise.all(names.slice(i, i + 10).map((n) => enter(port, n)))); return all; };
const people = [ann, ...await group(Array.from({ length: 49 }, (_, i) => `p${i}`))];
let head = 0, closes = 0; const viewers = [];
const view = (name) => { const me = { position: 0 }; const ws = new WebSocket(url(port, name), { origin: `http://localhost:${port}` }); ws.binaryType = "arraybuffer"; const send = (kind) => { if (ws.readyState === 1) ws.send(encodeClientMessage({ oldestOpenEdit: 1, kind }).bytes); }; const beat = setInterval(() => send({ case: "ping", value: {} }), 15000); me.end = () => { me.over = true; ws.close(); };
  ws.on("open", () => { me.began = performance.now(); send({ case: "hello", value: { protocol: Number(process.env.PROTOCOL), clientId: "", historyId: "", position: 0, page: crypto.getRandomValues(new Uint8Array(16)), pass: "" } }); });
  ws.on("message", (d, b) => { if (!b) return; const { kind: k } = decodeServerMessage(new Uint8Array(d)).value; if (k.case === "mark") send({ case: "mark", value: k.value }); if (k.case === "entries") me.position = Number(k.value.after) + k.value.entries.length; if (k.case === "part" && k.value.offset + k.value.bytes.length === k.value.size) me.position = Number(k.value.position); head = Math.max(head, me.position); if (me.position >= head && !me.full && head > 0) me.full = performance.now() - me.began; });
  ws.on("error", () => {}); ws.on("close", () => { clearInterval(beat); if (!me.over) closes++; }); return me; };
for (let i = 0; i < 200; i += 20) { viewers.push(...Array.from({ length: 20 }, (_, k) => view(`v${i + k}`))); await sleep(200); }
for (let i = 0; i < 600 && viewers.some((v) => v.position < head || head === 0); i++) await sleep(100);
say(`250 are there, viewers behind: ${viewers.filter((v) => v.position < head).length}`);
const edits = []; probe = spawn("taskset", ["-c", "3", process.execPath, "--no-warnings", join(here, "late.ts"), "probe", `${port}`], { stdio: ["ignore", "pipe", "inherit"], env: process.env }); let text = ""; const ready = Promise.withResolvers();
probe.stdout.on("data", (d) => { text += d; const lines = text.split("\n"); text = lines.pop(); for (const l of lines) { if (l === "READY") ready.resolve(); else if (l.startsWith("EDIT ")) edits.push(JSON.parse(l.slice(5))); else say("probe:", l); } }); await ready.promise;
const [{ webSocketDebuggerUrl: at }] = await (await fetch(`http://127.0.0.1:${inspect}/json`)).json(); const ins = new WebSocket(at); await new Promise((r) => ins.once("open", r)); let n = 0; const waits = new Map(); ins.on("message", (d) => { const m = JSON.parse(d); waits.get(m.id)?.(m.result ?? m); }); const ask = (method, params) => Promise.race([new Promise((r) => { waits.set(++n, r); ins.send(JSON.stringify({ id: n, method, params })); }), sleep(30000).then(() => ({ problem: "no answer" }))]);
const threads = () => Object.fromEntries(readdirSync(`/proc/${child.pid}/task`).map((t) => { const f = readFileSync(`/proc/${child.pid}/task/${t}/stat`, "utf8"); const p = f.slice(f.lastIndexOf(")") + 2).split(" "); return [t, Number(p[11]) + Number(p[12])]; }));
let lag = [], last = performance.now(); setInterval(() => { const t = performance.now(); lag.push(t - last - 20); last = t; }, 20);
const q = (list, p) => [...list].sort((a, b) => a - b)[Math.floor(list.length * p)]?.toFixed(0);
const phase = async (name, during = async () => {}, profile = false) => { await sleep(3000); if (profile) { await ask("Profiler.enable"); await ask("Profiler.setSamplingInterval", { interval: 500 }); await ask("Profiler.start"); } const from = Date.now(), before = threads(), cpu = process.cpuUsage(); lag = []; const over = { is: false }; const more = during(over); await sleep(seconds * 1000); over.is = true; const till = Date.now(), after = threads(), own = process.cpuUsage(cpu), profiled = profile ? await ask("Profiler.stop") : undefined; await more; await sleep(500);
  const mine = edits.filter(([t]) => t >= from && t < till), col = (i) => mine.map((e) => e[i]), busy = Object.keys(after).map((t) => after[t] - (before[t] ?? 0)).sort((a, b) => b - a), pc = (x) => ((x / (till - from)) * 1000).toFixed(0);
  say(`${name}: probe ${mine.length} edits, ms half ${q(col(5), .5)} 95% ${q(col(5), .95)} 99% ${q(col(5), .99)} longest ${Math.max(...col(5)).toFixed(0)} | page before sending 99% ${q(col(2), .99)}, server and way half ${q(col(3), .5)} 95% ${q(col(3), .95)} 99% ${q(col(3), .99)}, page after 99% ${q(col(4), .99)} | busiest threads of the server ${busy.slice(0, 3).map(pc)}% of a core, driver ${((own.user + own.system) / 10 / (till - from)).toFixed(0)}% late 99% ${q(lag, .99)} ms`);
  if (profiled?.profile) { const { nodes, samples, timeDeltas } = profiled.profile, self = new Map(), by = new Map(nodes.map((x) => [x.id, x])); let all = 0; samples.forEach((s, i) => { const { functionName: f, url: u } = by.get(s).callFrame; const key = `${f || "(anonymous)"} ${u.split("/").at(-1)}`; self.set(key, (self.get(key) ?? 0) + timeDeltas[i]); all += timeDeltas[i]; }); say(`  profile of ${(all / 1e6).toFixed(0)} s: ` + [...self].sort((a, b) => b[1] - a[1]).slice(0, 16).map(([k, v]) => `${k} ${(v / all * 100).toFixed(1)}%`).join(", ")); let run = 0; const busyRuns = []; samples.forEach((s, i) => { const f = by.get(s).callFrame.functionName; if (f === "(idle)" || f === "(program)") { if (run) busyRuns.push(run); run = 0; } else run += timeDeltas[i] / 1000; }); say(`  longest time in one go, ms: ${busyRuns.sort((a, b) => b - a).slice(0, 8).map((x) => x.toFixed(0))}`); } };
let isOver = false; const work = async (me, n, every) => { const ids = me.canvas.list(Task).map(({ id }) => id).slice(0, -1); await sleep(Math.random() * every); for (let i = 0; !isOver; i++) { const card = me.canvas.get(Task, ids[(n * 197 + i * 31) % ids.length]); await Promise.race([me.canvas.edit(Task.update(card, { week: 10 + ((card.week - 9) % 40) })).catch(() => {}), sleep(20000)]); await sleep(every); } };
await phase("only the probe");
people.forEach((me, n) => void work(me, n, 5000)); await phase("50 people work");
const agents = await group(Array.from({ length: 20 }, (_, i) => `agent${i}`)); agents.forEach((me, n) => void work(me, 100 + n, 1000)); await phase("and 20 agents", undefined, true); 
const opened = []; await phase("and a new page every 2 s", async (over) => { while (!over.is) { const v = view("new"); await sleep(2000); opened.push(v.full); v.end(); } }, true); say(`  new pages had everything after ms ${opened.map((x) => x?.toFixed(0) ?? "never")}`);
await phase("a new page every 2 s stopped");
await phase("200 viewers load at once", async () => { viewers.forEach((v) => v.end()); await sleep(500); viewers.splice(0); viewers.push(...Array.from({ length: 200 }, (_, i) => view(`w${i}`))); });
isOver = true; say(`connections that closed ${closes + [...people, ...agents].reduce((s, m) => s + m.closes, 0)}, server log ${readFileSync(join(dir, "log"), "utf8").split("\n").filter((l) => l && !/SAVED|Listening|Debugger|inspector/.test(l)).slice(-3).join(" / ").slice(0, 300)}`); process.exit(0);
