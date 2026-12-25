import type { Answer } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { decodeCoreInput } from "../../core/gen/core.ts";
import { create, edit, newCore, set } from "../../core/test/words.ts";
import { eventually, hears, joined, openWorld, settle, type World } from "./harness.ts";

const away: Answer = { tag: "failed", reason: "unavailable" };
const text = "t".repeat(65_536);
const card = edit("A1/x", "ann", [create("card", { x: 0 })]);

const moveOf = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

const largeOf = (number: number) =>
  edit(
    `B${number}/x`,
    "bob",
    Array.from({ length: 15 }, (_, index) => create(`b${number}-${index}`, { text })),
  );

type Outage = { here: World; decided: Array<string>; ends: () => Promise<void> };

function outage(): Outage {
  const decided: Array<string> = [];
  let isAway = true;

  const here = openWorld({
    openCore: async () => {
      const core = await newCore();

      return {
        step: (bytes) => {
          const input = decodeCoreInput(bytes);

          if (input.ok && input.value.kind.case === "decide") {
            decided.push(
              ...input.value.kind.value.proposals.map(
                ({ edit: { clientId, number } }) => `${clientId}${number}`,
              ),
            );
          }

          return core.step(bytes);
        },
      };
    },
  });

  here.answer(async (batch, really) => (isAway ? away : really(batch)));

  return {
    ...{ here, decided },
    ends: async () => {
      await eventually("the wait before the next attempt", () => here.clock.sleeping().length > 0);
      isAway = false;
      here.clock.pass(5000);
    },
  };
}

test("an edit that comes again in an outage is kept once, in its place, and its newest connection hears it", async () => {
  const { here, decided, ends } = outage();
  const bob = await joined(here, "B", { author: "bob" });

  bob.edit(largeOf(1));

  for (let time = 0; time < 20; time += 1) {
    const ann = await joined(here, "A");

    ann.edit(card);
    ann.edit(moveOf(2));
  }

  const ann = await joined(here, "A");

  ann.edit(card);
  ann.edit(moveOf(2));
  ann.edit(moveOf(3));
  await ends();
  await hears(ann, "A3 saved");
  expect(decided).toEqual(["B1", "A1", "A2", "A3"]);
  expect(ann.savedAt).toEqual(["A1 at 2", "A2 at 3", "A3 at 4"]);
});

test("in an outage, the large edits of one client leave room for the small ones of another", async () => {
  const { here, decided, ends } = outage();
  const bob = await joined(here, "B", { author: "bob" });
  const ann = await joined(here, "A");

  for (let number = 1; number <= 40; number += 1) {
    bob.edit(largeOf(number));
  }

  ann.edit(card);
  ann.edit(moveOf(2));
  await settle();
  expect(bob.heard, "nothing is refused").toEqual(["welcome bob as B at 0"]);
  expect(bob.connection(), "a page that comes again at once would only send all again").toBe(
    "open",
  );

  await ends();
  await hears(ann, "A2 saved");

  const kept = decided.filter((name) => name.startsWith("B"));

  expect((kept.length * 15) / 16, "MiB that the room kept of Bob").toBeLessThanOrEqual(16);
  expect(kept).toEqual(Array.from(kept, (_, index) => `B${index + 1}`));
});

test("when the journal is back, a page with too much gets a new connection, and all is saved in order", async () => {
  const { here, ends } = outage();
  const bob = await joined(here, "B", { author: "bob" });

  for (let number = 1; number <= 20; number += 1) {
    bob.edit(largeOf(number));
  }

  await ends();
  await expect.poll(bob.connection).toBe("closed");

  const again = await joined(here, "B", { author: "bob", position: bob.savedAt.length });

  for (let number = bob.savedAt.length + 1; number <= 20; number += 1) {
    again.edit(largeOf(number));
  }

  await hears(again, "B20 saved");
  expect([...bob.savedAt, ...again.savedAt]).toEqual(
    Array.from({ length: 20 }, (_, index) => `B${index + 1} at ${index + 1}`),
  );
});

test("what has its answer takes no room any more", async () => {
  const here = openWorld();
  const bob = await joined(here, "B", { author: "bob" });

  for (let number = 1; number <= 40; number += 1) {
    bob.edit(largeOf(number));
    await hears(bob, `B${number} saved`);
  }

  expect(bob.connection()).toBe("open");
});
