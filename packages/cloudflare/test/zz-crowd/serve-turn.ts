import { usualMemory } from "../packages/room/src/budget.ts";
import { newShares } from "../packages/room/src/shares.ts";
import { newTurns } from "../packages/room/src/turns.ts";
const all: Record<string, [number, number][]> = {};
for (const [name, bytes, holes] of [["4 bytes", 4, 0], ["152 bytes", 152, 0], ["1 byte... and 5,000 spare ones forgotten in front", 4, 5000], ["152 bytes, 5,000 spare forgotten in front", 152, 5000]] as [string, number, number][]) for (let round = 0; round < 60; round++) {
  let wake: (() => void) | undefined; const turns: number[] = []; const cpus: number[] = []; let cpu = process.threadCpuUsage(); let began = 0, read = 0; const reads: number[] = []; let last = 0; let isOpen = false;
  const nextTurn = () => { if (began) { turns.push(performance.now() - began); const c = process.threadCpuUsage(cpu); cpus.push((c.user + c.system) / 1000); } began = 0; return new Promise<void>((r) => { wake = () => { cpu = process.threadCpuUsage(); began = performance.now(); last = began; r(); }; }); };
  const line = newTurns(nextTurn, newShares(usualMemory), (e) => console.log(e)).open(() => "ann", () => { read++; if (isOpen) { const t = performance.now(); reads.push(t - last); last = t; } }, () => {}, (m) => m[0] === 1);
  const make = (spare: boolean, size = bytes) => { const m = new Uint8Array(size); m[0] = spare ? 1 : 0; return m; };
  line.arrive(make(false, 16384));
  for (let i = 0; i < holes; i++) line.arrive(make(true));
  for (let i = 0; i < 30000 && i < (holes ? 11000 : 10000); i++) line.arrive(make(false));
  isOpen = true; const before = read; let guard = 0;
  while (wake && guard++ < 5000) { const w = wake; wake = undefined; w(); await new Promise(setImmediate); }
  turns.sort((a, b) => b - a); reads.sort((a, b) => b - a);
  (all[name] ??= []).push([turns[0]!, Math.max(...cpus)]);
}

for (const [name, list] of Object.entries(all)) { const of = (k: 0 | 1) => list.slice(1).map((x) => x[k]).sort((a, b) => a - b); const [w, c] = [of(0), of(1)]; console.log(`${name}: longest turn of each of ${w.length} rounds: wall median ${w[w.length >> 1]!.toFixed(2)} max ${w.at(-1)!.toFixed(2)}; processor median ${c[c.length >> 1]!.toFixed(2)} max ${c.at(-1)!.toFixed(2)} ms`); }
