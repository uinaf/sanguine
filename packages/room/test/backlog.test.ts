import type { Answer } from "@sanguine.build/journal";
import { encodeClientMessage } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { openClient } from "../../client/src/client.ts";
import { newDevice } from "../../client/test/harness.ts";
import { decodeCoreInput } from "../../core/gen/core.ts";
import { create, edit, newCore, readEdits, set } from "../../core/test/words.ts";
import { leastSharedBytes } from "../src/budget.ts";
import {
  becomes,
  eventually,
  hears,
  joined,
  openWorld,
  settle,
  type Tab,
  trappingCore,
  type World,
} from "./harness.ts";
import { arrives, firstNumber, passes } from "./people.ts";

const away: Answer = { tag: "failed", reason: "unavailable" };
const text = "t".repeat(65_536);
const card = edit("A1/x", "ann", [create("card", { x: 0 })]);

const moveOf = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

function seeded(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state * 48_271) % 2_147_483_647;

    return state / 2_147_483_647;
  };
}

const isWaiting = ({ state }: { state: string }): boolean => state === "waiting";

const largeOf = (number: number, client = "B") =>
  edit(
    `${client}${number}/x`,
    client === "B" ? "bob" : `person-${client}`,
    Array.from({ length: 15 }, (_, index) => create(`${client}${number}-${index}`, { text })),
  );

async function savedIn({ journal }: World): Promise<Array<string>> {
  const place = { canvas: "canvas", log: "", history: "history" };
  const log: Array<Uint8Array> = [];

  for (;;) {
    const reading = await journal.read(place, log.length);

    if (reading.tag !== "entries") {
      throw new Error(`the journal said ${reading.tag}`);
    }

    log.push(...reading.entries.map(({ entry }) => entry));

    if (log.length >= reading.head) {
      return readEdits(log).map(({ clientId, number }) => `${clientId}/${number}`);
    }
  }
}

type Outage = { here: World; decided: Array<string>; ends: () => Promise<void> };

function outage(): Outage {
  const decided: Array<string> = [];
  let isAway = true;

  const here = openWorld({
    openCore: async () => {
      const core = await newCore();

      return {
        ...core,
        step: (bytes) => {
          const input = decodeCoreInput(bytes);

          if (input.ok && input.value.kind.case === "decide") {
            decided.push(
              ...input.value.kind.value.proposals.map(
                ({ edit: { clientId, number } }) => `${clientId}/${number}`,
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
      await passes(here, 5000);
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
  expect(decided).toEqual(["B/1", "A/1", "A/2", "A/3"]);
  expect(ann.savedAt).toEqual(["A1 at 2", "A2 at 3", "A3 at 4"]);
});

test("in an outage, the large edits of many people leave room for the small ones of another", async () => {
  const { here, decided, ends } = outage();
  const others: Array<Tab> = [];
  const ann = await joined(here, "A");

  for (const name of "BCDEFGHIJK") {
    const other = await joined(here, name, { author: `person-${name}` });

    others.push(other);

    for (const number of [1, 2, 3]) {
      other.edit(largeOf(number, name));
    }
  }

  ann.edit(card);
  ann.edit(moveOf(2));
  await settle();

  for (const { heard, connection } of others) {
    expect(heard, "nothing is refused").toHaveLength(1);
    expect(connection(), "a page that comes again at once would only send all again").toBe("open");
  }

  await ends();
  await hears(ann, "A2 saved");
  await passes(here, 90_000);

  const kept = decided.filter((name) => !name.startsWith("A"));

  expect(kept, "16 MiB of all together").toHaveLength(17);

  for (const name of "BCDEFGHIJK") {
    const mine = kept.filter((each) => each.startsWith(name));

    expect(mine, "in their order").toEqual(
      [1, 2, 3].slice(0, mine.length).map((n) => `${name}/${n}`),
    );
  }
});

test("when the journal is back, a page with too much sends the rest again, and all is saved in order", async () => {
  const { here, ends } = outage();
  const bob = await joined(here, "B", { author: "bob" });

  for (let number = 1; number <= 6; number += 1) {
    bob.edit(largeOf(number));
  }

  await ends();
  await passes(here, 90_000);
  expect(bob.savedAt, "what fits for one person").toHaveLength(3);
  bob.leaves();

  const again = await joined(here, "B", { author: "bob", position: 3 });

  for (let number = 4; number <= 6; number += 1) {
    again.edit(largeOf(number));
  }

  await passes(here, 90_000);
  expect([...bob.savedAt, ...again.savedAt]).toEqual(
    Array.from({ length: 6 }, (_, index) => `B${index + 1} at ${index + 1}`),
  );
});

test("what has its answer takes no room any more", async () => {
  const here = openWorld();
  const bob = await joined(here, "B", { author: "bob" });

  for (let number = 1; number <= 40; number += 1) {
    bob.edit(largeOf(number));
    await hears(bob, `B${number} saved`);
    here.clock.pass(40_000);
  }

  expect(bob.connection()).toBe("open");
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
  await hears(ann, "A1 refused trapped");
  await settle();
  expect(here.questions(), "how often the room asks the journal").toBe(1);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "A1 refused trapped"]);
});

test("50 pages wait a minute for the journal, and then each edit is saved once", async () => {
  const { here, decided, ends } = outage();
  const states = new Set<string>();
  const random = seeded(1);
  const pages: Array<Awaited<ReturnType<typeof openClient>>> = [];

  for (let page = 0; page < 50; page += 1) {
    pages.push(
      await openClient(
        {
          ...{ openCore: newCore, device: newDevice(), clock: here.clock, random },
          newName: () => crypto.getRandomValues(new Uint8Array(16)),
          report: (error) => here.problems.push({ canvas: "canvas", error }),
          digest: async (content) =>
            new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
          connect: ({ opened, received, closed }) => {
            const seat = here.rooms.join("canvas", {
              sender: { id: `person ${page}` },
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
    for (let number = 1; number <= 20; number += 1) {
      const changes =
        index === 0 ? largeOf(number).edit.changes : [create(`${index}-${number}`, { x: index })];

      await page.add({ kind: "changes", changes });
    }
  }

  for (let seconds = 0; seconds < 60; seconds += 1) {
    here.clock.pass(1000);
    await settle();
    look();
  }

  expect([...states], "what the pages say in the outage").toEqual(["waiting"]);
  await ends();

  const deadline = performance.now() + 60_000;

  while (
    performance.now() < deadline &&
    pages.some((page) => page.picture().list.some(isWaiting))
  ) {
    await settle();
    here.clock.pass(250);
  }

  const often = new Map<string, number>();

  for (const name of decided) {
    often.set(name, (often.get(name) ?? 0) + 1);
  }

  expect(pages.flatMap((page) => page.picture().list).filter(isWaiting), "not saved").toEqual([]);
  expect(often.size, "different edits").toBe(50 * 20);

  const saved = await savedIn(here);

  expect(saved, "what the log has").toHaveLength(50 * 20);
  expect(new Set(saved).size, "each once").toBe(50 * 20);
  expect(Math.max(...often.values()), "how often the core gets one edit").toBeLessThanOrEqual(2);
  expect(here.problems).toEqual([]);

  for (const page of pages) {
    await page.close();
  }
});

test("a burst of drags with an edit behind it keeps its connection when the shared space is full", async () => {
  let turn = Promise.resolve();
  const stored = Promise.withResolvers<void>();

  const here = openWorld({
    memory: { sharedBytes: leastSharedBytes },
    nextTurn: async () => {
      await turn;
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
    },
  });

  const bob = await joined(here, "B", { author: "bob" });
  const ann = await arrives(here, "ann");

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });

  [1, 2, 3].forEach((number) => bob.edit(largeOf(number)));
  await settle();

  const held = Promise.withResolvers<void>();

  turn = held.promise;

  const drag = (objectId: string, places: ReadonlyArray<string>) => {
    const fields = places.map((value) => ({
      ...{ name: "x", value: { kind: { case: "text", value } } as const },
    }));

    const message = encodeClientMessage({
      oldestOpenEdit: 1,
      kind: { case: "drag", value: { objectId, fields, nextEdit: 1 } },
    });

    ann.says(message.ok ? message.bytes : expect.fail("the schema refuses the drag"));
  };

  drag("seen", ["here"]);

  for (let object = 0; object < 100; object += 1) {
    drag(`card${object}`, ["x".repeat(1200)]);

    if (object === 20) {
      drag("seen", []);
    }
  }

  const key = await ann.client.add({ kind: "changes", changes: [create("mine", { x: 1 })] });
  const stateOf = () => ann.client.picture().list.find((item) => item.key === key)?.state;

  await settle();
  held.resolve();
  await settle();
  expect(ann.client.picture().connection).toBe("live");
  stored.resolve();
  await becomes(stateOf, "saved");
  expect(ann.dials(), "connections").toBe(1);
  const itsName = `${ann.device.kept?.clientId}/${firstNumber(key)}`;

  expect((await savedIn(here)).filter((name) => name === itsName)).toEqual([itsName]);
  await passes(here, 2000);
  expect(bob.heard.filter((line) => line.includes("seen"))).toEqual([
    expect.stringContaining("drags seen"),
    expect.stringContaining("ends its drag of seen"),
  ]);
});
