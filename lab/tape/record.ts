/** record.ts <file> <first seed> <stories> <steps> : one tape. */
import { closeSync, openSync, writeSync } from "node:fs";
import { hash } from "node:crypto";
import { decodeCoreInput } from "../../model/src/messages.ts";
import { compare } from "../../model/src/compare.ts"; import type { Core, OpenCore } from "../../model/src/core.ts"; import { Coverage } from "../../model/src/coverage.ts"; import { generate } from "../../model/src/generate.ts"; import { checkInvariants } from "../../model/src/invariants.ts"; import { openCore } from "../../model/src/blood.ts";
const [file = "", ...rest] = process.argv.slice(2); const [seed = 1, stories = 1, steps = 60] = rest.map(Number);
const out = openSync(file, "w"); writeSync(out, "SGT1"); const start = performance.now(); let bytesOnce = 0; let [leanCores, fullCores, kept, keptOut] = [0, 0, 0, 0]; let [edits, saved, calls, bytesIn, bytesOut, tapeMs] = [0, 0, 0, 0, 0, 0];
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
for (let s = seed; s < seed + stories; s += 1) {
  const all: Array<Array<[Uint8Array, Uint8Array]>> = []; const parts: Array<Uint8Array> = []; const cores: Array<Array<Uint8Array>> = []; const pieces = new Map<string, number>(); const piece = (bytes: Uint8Array): Uint8Array => { const name = hash("sha256", bytes, "base64"); const known = pieces.get(name); if (known !== undefined) return u32(known); const at = pieces.size; pieces.set(name, at); parts.push(Uint8Array.of(4), u32(bytes.length), bytes.slice()); bytesOnce += bytes.length; return u32(at); };
  const open: OpenCore = async () => { const core = await openCore(); const steps: Array<Uint8Array> = [Uint8Array.of(2)]; cores.push(steps); const heard: Array<[Uint8Array, Uint8Array]> = []; all.push(heard); return { step: (input) => { const asked = piece(input); bytesIn += input.length; const output = core.step(input); const got = piece(output); steps.push(Uint8Array.of(3), asked, got); calls += 1; bytesOut += output.length; heard.push([input.slice(), output.slice()]); return output; } } satisfies Core; };
  const ops = generate(s, steps); const coverage = new Coverage(); coverage.startSequence();
  const wrong = (await compare(open, ops, coverage)) ?? (await checkInvariants(openCore, ops)); if (wrong) { console.log(`seed ${s} differs from the model`, wrong); process.exit(1); }
  if (process.env["LEAN"]) { parts.length = 0; cores.length = 0; pieces.clear();
    for (const heard of all) { // leaves out each reading of a whole copy except the last, and proves that nothing else changes
      const isReading = ([input]: [Uint8Array, Uint8Array]) => { const m = decodeCoreInput(input); return m.ok && m.value.kind.case === "read"; }; let last = heard.length; while (last > 0 && isReading(heard[last - 1]!)) last -= 1;
      let short = heard.filter((step, i) => i >= last || !isReading(step)); const again = await openCore(); leanCores += 1;
      if (!short.every(([input, output]) => Buffer.compare(again.step(input), output) === 0)) { short = heard; fullCores += 1; }
      const steps: Array<Uint8Array> = [Uint8Array.of(2)]; cores.push(steps); for (const [input, output] of short) { const [a, b] = [piece(input), piece(output)]; steps.push(Uint8Array.of(3), a, b); kept += 1; keptOut += output.length; } } }
  edits += coverage.edits; saved += [...coverage.counts].find(([name]) => name === "answer saved")![1];
  const t = performance.now(); writeSync(out, Buffer.concat([Uint8Array.of(1), u32(s), u32(coverage.edits), ...parts, ...cores.flat()])); tapeMs += performance.now() - t;
}
closeSync(out); const seconds = (performance.now() - start) / 1000;
console.log(JSON.stringify({ file, stories, edits, saved, calls, bytesIn, bytesOut, bytesOnce, leanCores, fullCores, kept, keptOut, seconds: Number(seconds.toFixed(1)), tapeSeconds: Number((tapeMs / 1000).toFixed(1)), editsPerSecond: Math.round(edits / seconds) }));
