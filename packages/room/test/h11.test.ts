import { expect, test } from "vite-plus/test";
import { decodeCoreInput, decodeCoreOutput } from "../../core/gen/core.ts";
import { asks, create, edit, newCore, set, startRun, undoRun } from "../../core/test/words.ts";
import { becomes, hears, joined, openWorld, type World } from "./harness.ts";

function block(here: World) {
  const gate = Promise.withResolvers<void>();
  here.answer(async (batch, commit) => {
    await gate.promise;

    return commit(batch);
  });

  return gate.resolve;
}

for (const first of ["saved", "refused"] as const) {
  for (const mode of ["no retry", "retry together", "retry split", "still pending"] as const) {
    test(`${first} / ${mode}`, async () => {
      const groups: Array<{ names: Array<string>; held: ReadonlyArray<string> }> = [];
      const answers: Array<string> = [];

      const here = openWorld({
        openCore: async () => {
          const core = await newCore();

          return {
            ...core,
            step(bytes) {
              const input = decodeCoreInput(bytes);

              if (input.ok && input.value.kind.case === "decide") {
                const { proposals, heldIds } = input.value.kind.value;
                groups.push({
                  names: proposals.map(({ edit }) => edit.clientId + edit.number),
                  held: heldIds,
                });
              }

              const result = core.step(bytes);
              const output = decodeCoreOutput(result);

              if (output.ok && output.value.kind.case === "released") {
                for (const a of output.value.kind.value.answers) {
                  answers.push(`${a.clientId}${a.editNumber} ${a.outcome.case}`);
                }
              }

              return result;
            },
          };
        },
      });

      const a = await joined(here, "A");
      const b = await joined(here, "B", { author: "bot for ann" });
      const c = await joined(here, "C", { author: "ben" });
      a.edit(edit("A1/a", "ann", [create("card"), create("other")]));
      await hears(a, "A1 saved");
      b.edit(asks("B1/b", "bot for ann", startRun()));
      await hears(b, "B1 saved");
      a.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
      await hears(a, "hold 1 for 3750");
      const gate = block(here);
      const write = (n: number) => c.edit(edit(`C${n}/c`, "ben", [set("other", "x", n)]));
      write(1);
      await becomes(() => here.batches.length, 3);
      const original = edit("A2/a", "ann", [set(first === "saved" ? "card" : "absent", "x", 7)]);
      a.edit(original);
      a.say({ case: "hold", value: { grab: 1, objectIds: [], over: true } });
      a.leaves();
      write(2);

      const agent = (n: number) =>
        b.edit(edit(`B${n}/b`, "bot 2/ann", [set("card", `fresh${n}`, n)]));

      if (mode === "still pending") {
        agent(2);
      }

      here.clock.pass(4500);
      gate();
      await hears(c, "C2 saved");
      expect(answers).toContain(`A2 ${first}`);
      expect(a.heard.some((line) => line.startsWith("A2 "))).toBe(false);
      const again = await joined(here, "A", { position: 2 });

      if (mode !== "still pending") {
        const resume = block(here);
        write(3);
        await becomes(() => here.batches.length, 5);
        agent(2);

        if (mode === "retry split" || mode === "no retry") {
          for (let n = 4; n <= 7; n++) {
            c.edit(asks(`C${n}/c`, "ben", undoRun(1)));
          }
        }

        if (mode !== "no retry") {
          again.edit(original);
        }

        resume();

        if (mode !== "no retry") {
          await hears(again, first === "saved" ? "A2 saved" : "A2 refused objectMissing");
        }
      }

      await becomes(() => b.heard.some((s) => s.startsWith("B2 ")), true);
      agent(3);
      await hears(b, "B3 saved");
      const outcome = b.heard.find((s) => s.startsWith("B2 "));
      expect(here.problems).toEqual([]);
      const at = groups.findIndex((g) => g.names.includes("B2"));
      const initial = groups.findIndex((g) => g.names.includes("A2"));
      expect(initial).toBeGreaterThan(0);
      expect(groups[at]?.held).toEqual(mode === "still pending" ? ["card"] : []);

      if (mode === "still pending") {
        expect(at).toBe(initial);
      } else {
        expect(at).toBeGreaterThan(initial);
      }

      expect(outcome).toBe(
        mode === "still pending" ? "B2 refused held: card by ann for 1000" : "B2 saved",
      );
    });
  }
}
