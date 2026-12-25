import { decodeCoreOutput, encodeCoreInput } from "../gen/core.ts";
import { expect, test } from "vite-plus/test";

import { ask } from "../src/core.ts";
import { bareCore, changes, create, decide, edit, set, stored } from "./words.ts";

const rounds = 1500;
const mostGrowth = 2;

async function canvasOf(count: number) {
  const core = await bareCore();
  const ids = Array.from({ length: count }, (_, index) => `card${index}`);
  let head = 0;
  let number = 0;

  const save = (name: string, list: Parameters<typeof edit>[2], oldest: number) => {
    ask(core, decide(edit(name, "ann", list, oldest)));
    head += 1;
    ask(core, stored(head));
  };

  const answer = () => {
    for (let page = 0; ; page += 1) {
      const output = ask(core, changes(number, page));

      if (output.case !== "changes") {
        throw new Error(`the core gave ${output.case}`);
      }

      if (!output.value.more) {
        number = output.value.number;

        return output.value;
      }
    }
  };

  for (let at = 0; at < count; at += 100) {
    save(
      `A${head + 1}/x`,
      ids.slice(at, at + 100).map((id) => create(id, { x: 0 })),
      head + 1,
    );
  }

  answer();

  return {
    fastest: Infinity,
    round(this: { fastest: number }) {
      const id = ids[(head * 7919) % count] ?? "";

      save(`A${head + 1}/x`, [set(id, "x", head)], head + 1);

      const input = encodeCoreInput({ kind: changes(number) });

      if (!input.ok) {
        throw new Error("the input does not fit the schema");
      }

      const start = performance.now();
      const output = core.step(input.bytes);

      this.fastest = Math.min(this.fastest, performance.now() - start);

      const said = decodeCoreOutput(output);

      if (!said.ok || said.value.kind.case !== "changes") {
        throw new Error("the core did not say what changed");
      }

      number = said.value.kind.value.number;

      return said.value.kind.value;
    },
  };
}

test("the work of an answer that is not whole does not grow with the canvas", async () => {
  const small = await canvasOf(400);
  const large = await canvasOf(10_000);

  for (let round = 0; round < rounds; round += 1) {
    for (const canvas of round % 2 === 0 ? [small, large] : [large, small]) {
      expect(canvas.round()).toMatchObject({ whole: false, objects: [{}], more: false });
    }
  }

  const growth = large.fastest / small.fastest;

  expect(growth < mostGrowth ? "the same work" : "more work on a larger canvas").toBe(
    "the same work",
  );
});
