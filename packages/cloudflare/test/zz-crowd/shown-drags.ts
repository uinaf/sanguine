import { setTimeout as sleep } from "node:timers/promises";
import { relayDrags } from "../packages/room/src/drags.ts";
import { encodeClientMessage, decodeClientMessage } from "../proto/gen/v1.ts";
const [C, O] = [Number(process.argv[2]), 100]; let seen = 0;
const waits: Array<() => void> = [];
const clock: any = { now: Date.now, sleep: () => new Promise<void>((r) => { waits.push(r); }) };
const readers = [{ client: "x", send: (_: Uint8Array) => { seen++; } }];
const drags: any = relayDrags(clock, new AbortController().signal, (e: any) => console.log(e), () => readers, { has: () => false } as any, () => ({ own: 32768, all: 1e9 }));
const gc = async () => { for (let i = 0; i < 5; i++) { (globalThis as any).gc(); await sleep(20); } const m = process.memoryUsage(); return m.heapUsed + m.arrayBuffers; };
const before = await gc();
for (let o = 0; o < O; o++) { for (let c = 0; c < C; c++) { const objectId = `${c}-${o}-`.padEnd(64, "abcdefgh"); const m: any = encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "drag", value: { objectId, fields: [{ name: "x", value: { kind: { case: "whole", value: o } } }], nextEdit: 2 } } }); const d: any = decodeClientMessage(m.bytes); drags.take({ sender: { id: "ann" }, clientId: `client-${c}`, drag: d.value.kind.value }, m.bytes.length); }
  for (let i = 0; i < 100 && seen < (o + 1) * C; i++) { await new Promise(setImmediate); waits.splice(0).forEach((w) => w()); } }
const after = await gc();
console.log(`${C} clients x ${O} shown: seen ${seen}, ${((after - before) / 2 ** 20).toFixed(1)} MiB, ${((after - before) / C / O).toFixed(0)} bytes each`); (globalThis as any).keep = [drags]; drags.leaves("nobody"); process.exit(0);
