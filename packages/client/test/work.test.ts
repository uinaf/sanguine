import { expect, test } from "vite-plus/test";

import { bytesOf, created, entry, fieldSet } from "../../core/test/words.ts";
import { newDevice, entries, newTab, taken, welcome } from "./harness.ts";

const rounds = 600;
const mostGrowth = 2;

async function tabWith(count: number) {
  const ids = Array.from({ length: count }, (_, index) => `card${index}`);
  const tab = await newTab(newDevice());
  const line = await tab.line(0);
  const places = new Map(ids.map((id) => [id, 0]));
  let position = 0;

  const log = Array.from({ length: count / 100 }, (_, index) =>
    bytesOf(
      entry(
        `B${index + 1}/x`,
        "bob",
        ids.slice(index * 100, index * 100 + 100).map((id) => created(id, { x: 0 })),
      ),
    ),
  );

  line.tell(welcome(log.length));

  for (const each of log) {
    line.tell(entries(position, each));
    position += 1;
  }

  await taken(tab);
  expect(tab.client.picture().objects.size).toBe(count);

  return {
    fastest: Infinity,
    async round(this: { fastest: number }) {
      const id = ids[(position * 7919) % count] ?? "";
      const move = fieldSet(id, "x", position, places.get(id) ?? 0, "bob");
      const bytes = bytesOf(entry(`B${position + 1}/x`, "bob", [move]));

      places.set(id, position);

      const start = performance.now();

      line.tell(entries(position, bytes));
      await taken(tab);
      this.fastest = Math.min(this.fastest, performance.now() - start);
      position += 1;
    },
  };
}

test("the work of a tab for a move by someone else does not grow with the canvas", async () => {
  const small = await tabWith(400);
  const large = await tabWith(10_000);

  for (let round = 0; round < rounds; round += 1) {
    for (const canvas of round % 2 === 0 ? [small, large] : [large, small]) {
      await canvas.round();
    }
  }

  const growth = large.fastest / small.fastest;

  expect(growth < mostGrowth ? "the same work" : "more work on a larger canvas").toBe(
    "the same work",
  );
});
