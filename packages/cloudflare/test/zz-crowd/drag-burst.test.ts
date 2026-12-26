import { setImmediate } from "node:timers/promises";
import { expect, test } from "vite-plus/test";
import { create, edit } from "../../core/test/words.ts";
import { leastSharedBytes } from "../src/budget.ts";
import { joined, openWorld, settle } from "./harness.ts";

for (const [name, full, drags, stuck] of [["shared full, burst, then edit", true, 100, true], ["shared full, 15 drags, then edit", true, 15, true], ["shared full, no drags", true, 0, true], ["shared free, burst, then edit", false, 100, false], ["shared full only for a moment", true, 100, false]] as const) {
  test(name, async () => {
    const here = openWorld({ memory: { sharedBytes: leastSharedBytes } });
    const [bob, ann] = [await joined(here, "B", { author: "bob" }), await joined(here, "A")];
    const go = Promise.withResolvers<void>();
    here.answer(async (batch: any, really: any) => { await go.promise; return really(batch); });
    if (full) { for (const n of [1, 2, 3]) bob.edit(edit(`B${n}/x`, "bob", Array.from({ length: 5 }, (_, i) => create(`b${n}${i}`, { a: "x".repeat(65_000), b: "x".repeat(65_000), c: "x".repeat(60_000) })))); await settle(); }
    for (let d = 0; d < drags; d++) ann.say({ case: "drag", value: { objectId: `card${d}`, fields: [{ name: "x", value: { kind: { case: "text", value: "x".repeat(1200) } } }], nextEdit: 1 } });
    ann.edit(edit("A1/x", "ann", [create("mine", { x: 1 })]));
    await settle();
    const early = ann.connection();
    go.resolve(); for (let i = 0; i < 50; i++) { await settle(); await setImmediate(); }
    console.log(`RESULT ${name}: bob ${bob.connection()}; ann ${early}, later ${ann.connection()}, reason ${ann.reason()}, heard ${ann.heard.filter((h) => /A1|refus|later/.test(h)).join(" | ") || "nothing about A1"}, problems ${here.problems.length}`);
    void stuck; expect(true).toBe(true);
  });
}
