import type { Answer } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { openClient } from "../../client/src/client.ts";
import { newDevice } from "../../client/test/harness.ts";
import { decodeCoreInput } from "../../core/gen/core.ts";
import { create, edit, newCore, set } from "../../core/test/words.ts";
import {
  becomes,
  eventually,
  hears,
  joined,
  joinedUnproven,
  openWorld,
  settle,
  trappingCore,
  type World,
} from "./harness.ts";

const away: Answer = { tag: "failed", reason: "unavailable" };
const text = "t".repeat(65_536);
const card = edit("A1/x", "ann", [create("card", { x: 0 })]);

const moveOf = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

const isWaiting = ({ state }: { state: string }): boolean => state === "waiting";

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

test("small edits of 511 clients fit beside the large ones of another", async () => {
  const { here, decided, ends } = outage();
  const bob = await joined(here, "B", { author: "bob" });

  for (let number = 1; number <= 20; number += 1) {
    bob.edit(largeOf(number));
  }

  const people = Array.from({ length: 511 }, (_, index) => `P${index}n`);

  for (const client of people) {
    const tab = await joinedUnproven(here, client);

    tab.edit({
      ...edit("A1/x", "ann", [create(client, { x: 0 })]),
      edit: { ...edit("A1/x", "ann", [create(client, { x: 0 })]).edit, clientId: client },
    });
  }

  await ends();
  await eventually("every edit is decided", () => here.rooms.state("canvas") === "serving");
  await settle();
  expect(decided.filter((name) => name.startsWith("P")).length, "small edits").toBe(511);
});

test("a refusal that a page asks for again and again waits once", async () => {
  const here = openWorld({ openCore: () => trappingCore((kind) => kind.case === "decide") });
  const first = await joined(here, "A");

  first.edit(card);
  await hears(first, "reconnect");

  const ann = await joined(here, "A");
  const { promise: answered, resolve: answer } = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await answered;

    return really();
  });

  for (let time = 0; time < 50; time += 1) {
    ann.edit(card);
  }

  await becomes(here.questions, 1);
  answer(undefined);
  await becomes(here.questions, 2);
  await settle();
  expect(ann.heard).toEqual(["welcome ann as A at 0", "A1 refused trapped", "A1 refused trapped"]);
});

test("50 pages wait ten minutes for the journal, and then each edit is saved once", async () => {
  const { here, decided, ends } = outage();
  const states = new Set<string>();
  const pages: Array<Awaited<ReturnType<typeof openClient>>> = [];

  for (let page = 0; page < 50; page += 1) {
    pages.push(
      await openClient(
        {
          ...{ openCore: newCore, device: newDevice(), clock: here.clock, random: Math.random },
          report: (error) => here.problems.push({ canvas: "canvas", error }),
          digest: async (content) =>
            new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
          connect: ({ opened, received, closed }) => {
            const seat = here.rooms.join("canvas", {
              author: `person ${page}`,
              send: (message) => queueMicrotask(() => received(message)),
              close: () => queueMicrotask(closed),
            });

            queueMicrotask(opened);

            return { send: seat.receive, close: seat.leave };
          },
        },
        () => {},
      ),
    );
  }

  await eventually("every page is live", async () => {
    await settle();

    return pages.every((page) => page.picture().connection === "live");
  });

  const look = () => {
    for (const { state } of pages.flatMap((page) => page.picture().list)) {
      states.add(state);
    }
  };

  for (const [index, page] of pages.entries()) {
    const large = index === 0 ? { text } : { x: index };

    for (let number = 1; number <= (index === 0 ? 260 : 4); number += 1) {
      await page.change([create(`${index}-${number}`, large)]);
    }
  }

  for (let seconds = 0; seconds < 600; seconds += 1) {
    here.clock.pass(1000);
    await settle();
    look();
  }

  expect([...states], "what the pages say in the outage").toEqual(["waiting"]);
  await ends();

  let seconds = 0;

  while (seconds < 60 && pages.some((page) => page.picture().list.some(isWaiting))) {
    here.clock.pass(1000);
    seconds += 1;
    await settle();
  }

  const names = here.batches.length;
  const often = new Map<string, number>();

  for (const name of decided) {
    often.set(name, (often.get(name) ?? 0) + 1);
  }

  expect(names).toBeGreaterThan(0);
  expect(seconds, "seconds until all is saved").toBeLessThan(30);
  expect(often.size, "different edits").toBe(260 + 49 * 4);
  expect(Math.max(...often.values()), "how often the core gets one edit").toBeLessThanOrEqual(2);
  expect(here.problems).toEqual([]);

  for (const page of pages) {
    await page.close();
  }
});
