import { usualMemory } from "../packages/room/src/budget.ts";
import { newShares } from "../packages/room/src/shares.ts";
import { newTurns } from "../packages/room/src/turns.ts";
import { decodeClientMessage, encodeClientMessage } from "../proto/gen/v1.ts";
import { edit, set, create } from "../packages/core/test/words.ts";
const enc = (kind: any) => { const m: any = encodeClientMessage({ oldestOpenEdit: 1, kind }); if (!m.ok) throw new Error(JSON.stringify(m)); return m.bytes as Uint8Array; };
const isSpare = (b: Uint8Array) => { if (b.length > 8192) return false; const m: any = decodeClientMessage(b); return m.ok && m.value.kind.case === "drag" && m.value.kind.value.fields.length > 0; };
const drag = (n: number, size = 1) => enc({ case: "drag", value: { objectId: `card${n}`, fields: [{ name: "x", value: { kind: { case: "text", value: "x".repeat(size) } } }], nextEdit: 1 } });
const fields = (k: number) => (n: number) => enc({ case: "edit", value: edit(`A${n}/x`, "ann", Array.from({ length: k }, (_, i) => set("c", "f", i))).edit });
const large = enc({ case: "edit", value: edit("A1/x", "ann", Array.from({ length: 15 }, (_, i) => create(`l${i}`, { a: "t".repeat(65000) }))).edit });
for (const [name, make] of [["small edits", fields(1)], ["edits of 90 changes", fields(90)], ["edits of about 8 KiB", fields(400)], ["small edits, then small drags", null]] as const) for (let round = 0; round < 3; round++) {
  let read = 0; const go = Promise.withResolvers<void>(); const shares = newShares(usualMemory);
  const line = newTurns(() => go.promise, shares, () => {}).open(() => "ann", () => { read++; }, () => {}, isSpare);
  const [e, d] = [fields(1), drag(1)]; const msg = make === null ? e(5) : make(5); let n = 0;
  for (; ; n++) { const free = shares.take("ann", 1536 + msg.length, true); if (!free) break; free(); line.arrive(make === null && n > 5000 ? d.slice() : msg.slice()); }
  const slow = (m: Uint8Array) => { const t = performance.now(); line.arrive(m); return performance.now() - t; };
  const first = slow(drag(1, 1000)); const next = Array.from({ length: 200 }, (_, i) => slow(drag(i, 1000))); const big = slow(large);
  const t = performance.now(); line.close(); const close = performance.now() - t;
  if (round) console.log(`${name} (${msg.length} bytes, ${n} in the line): first drag ${first.toFixed(2)} ms, 200 more at most ${Math.max(...next).toFixed(2)}, an edit of 1 MiB ${big.toFixed(2)}, close ${close.toFixed(1)}`);
}
process.exit(0);
