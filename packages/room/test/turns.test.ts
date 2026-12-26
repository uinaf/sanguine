import type { Proposal } from "@sanguine.build/core";
import { encodeClientMessage } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { create, edit, readEdits, set } from "../../core/test/words.ts";
import { eachBytes, usualMemory } from "../src/budget.ts";
import { newShares } from "../src/shares.ts";
import { newTurns } from "../src/turns.ts";
import { becomes, joined, openWorld, settle, type Tab, type World } from "./harness.ts";
import { passes } from "./people.ts";

const turnBytes = 16 * 1024;
const many = Array.from({ length: 1000 }, (_, index) => index + 1);
const annsCard = edit("A1/x", "ann", [create("card", { x: 0 })]);
const bobsCard = edit("B1/x", "bob", [create("other")]);

const moveOf = (number: number): Proposal =>
  edit(`A${number}/x`, "ann", [set("card", "x", number)]);

const refusedOf = (number: number): Proposal =>
  edit(`A${number}/x`, "ann", [set("nothing", "x", number)]);

const savedOf = (number: number): Proposal => (number === 1 ? annsCard : moveOf(number));

function sizeOf({ edit: value, oldestOpenEdit }: Proposal): number {
  const message = encodeClientMessage({ oldestOpenEdit, kind: { case: "edit", value } });

  return message.ok ? message.bytes.length : Infinity;
}

function heldTurns(): { here: World; goOn: () => void } {
  const gate = Promise.withResolvers<void>();
  let isReading = false;

  const here = openWorld({
    nextTurn: async () => {
      if (!isReading) {
        isReading = true;
        await gate.promise;
      }

      await new Promise((resolve) => {
        setImmediate(resolve);
      });
    },
  });

  return { here, goOn: gate.resolve };
}

const answersIn = ({ heard }: Tab): Array<string> =>
  heard
    .filter((line) => /^A\d+ (?:saved|refused)/u.test(line))
    .map((line) => line.split(" ")[0] ?? "");

const names = many.map((number) => `A${number}`);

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
      return readEdits(log).map(({ clientId, number }) => `${clientId}${number}`);
    }
  }
}

test.each([
  ["saved", savedOf],
  ["refused", refusedOf],
] as const)(
  "one edit does not wait for 1,000 others that are %s",
  { timeout: 30_000 },
  async (_, editOf) => {
    const { here, goOn } = heldTurns();
    const ann = await joined(here, "A");
    const bob = await joined(here, "B", { author: "bob" });

    for (const number of many) {
      ann.edit(editOf(number));
    }

    bob.edit(bobsCard);
    await becomes(() => bob.heard.includes("B1 saved"), true);
    await settle();

    const first = answersIn(ann);
    const bytes = first.reduce((sum, _name, index) => sum + sizeOf(editOf(index + 1)), 0);

    expect(first, "in order").toEqual(names.slice(0, first.length));
    expect(first.length, "the answers in the first turn").toBeGreaterThan(0);
    expect(bytes, "the bytes that Bob waited for").toBeLessThan(turnBytes + sizeOf(editOf(1000)));

    goOn();
    await becomes(() => answersIn(ann).length, many.length);
    expect(answersIn(ann)).toEqual(names);
  },
);

test(
  "a connection that ends in the middle of its edits, and comes back, saves each one once and in order",
  { timeout: 30_000 },
  async () => {
    const { here, goOn } = heldTurns();
    const first = await joined(here, "A");

    for (const number of many) {
      first.edit(savedOf(number));
    }

    await becomes(async () => (await savedIn(here)).length > 0, true);
    first.leaves();

    const again = await joined(here, "A");

    for (const number of many) {
      again.edit(savedOf(number));
    }

    goOn();
    await becomes(() => new Set(answersIn(again)).size, many.length);
    expect(await savedIn(here)).toEqual(names);
  },
);

test(
  "a drag that is too large for any round ends the connection when it does not fit any more",
  { timeout: 30_000 },
  async () => {
    const { here } = heldTurns();
    const ann = await joined(here, "A");
    const value = { kind: { case: "text" as const, value: "t".repeat(65_536) } };
    const fields = many.slice(0, 15).map((each) => ({ name: `f${each}`, value }));

    for (const _ of many.slice(0, 20)) {
      ann.say({ case: "drag", value: { objectId: "card", fields, nextEdit: 1 } });
    }

    expect(ann.connection()).toBe("closed");
  },
);

test(
  "what does not fit any more gets no answer, and nothing after it is saved",
  { timeout: 30_000 },
  async () => {
    const { here, goOn } = heldTurns();
    const ann = await joined(here, "A");
    const text = "t".repeat(65_536);

    const large = Array.from({ length: 20 }, (_, index) =>
      edit(
        `A${index + 1}/x`,
        "ann",
        Array.from({ length: 15 }, (_each, card) => create(`a${index}-${card}`, { text })),
      ),
    );

    for (const each of large) {
      ann.edit(each);
    }

    ann.edit(edit("A21/x", "ann", [create("small")]));
    goOn();
    await passes(here, 90_000);

    const saved = await savedIn(here);

    expect(saved).toEqual(names.slice(0, saved.length));
    expect(saved.length).toBeGreaterThan(0);
    expect(saved.length).toBeLessThan(20);
  },
);

const firstOf = (message: Uint8Array): string => new TextDecoder().decode(message.subarray(0, 2));

test.each([
  { name: "all fit", sent: "e0 p1 e2 p3 e4", read: "e0 p1 e2 p3 e4" },
  { name: "one place has to go", sent: "e0 p1 e2 p3 e4 e5", read: "e0 e2 p3 e4 e5" },
  { name: "every place has to go", sent: "e0 p1 e2 p3 e4 p5 e6 p7 e8", read: "e0 e2 e4 e6 e8" },
])(
  "only spare messages are forgotten, the oldest first, and all others keep their order: $name",
  async ({ sent, read: expected }) => {
    const turn = Promise.withResolvers<void>();
    const read: Array<string> = [];
    const lost: Array<string> = [];

    const line = newTurns(
      async () => turn.promise,
      newShares({ ...usualMemory, connections: 1, sharedBytes: 3 * (turnBytes + eachBytes) }),
      (problem) => expect.fail(problem.message),
    ).open(
      () => "ann",
      (message) => void read.push(firstOf(message)),
      (message) => void lost.push(firstOf(message)),
      (message) => firstOf(message).startsWith("p"),
    );

    for (const name of sent.split(" ")) {
      line.arrive(new TextEncoder().encode(name.padEnd(turnBytes)));
    }

    turn.resolve();
    await becomes(() => read.length, expected.split(" ").length);
    expect({ read: read.join(" "), lost }).toEqual({ read: expected, lost: [] });
  },
);

test("a message that arrives makes the room look at no other one, however many wait", () => {
  let looks = 0;
  let most = 0;

  const line = newTurns(
    () => new Promise(() => {}),
    newShares({ ...usualMemory, connections: 1 }),
    (problem) => expect.fail(problem.message),
  ).open(
    () => "ann",
    () => {},
    (message) => expect.fail(`the room lost ${firstOf(message)}`),
    (message) => {
      looks += 1;

      return firstOf(message).startsWith("p");
    },
  );

  line.arrive(new Uint8Array(turnBytes));

  for (let index = 0; index < 20_000; index += 1) {
    looks = 0;
    line.arrive(new TextEncoder().encode(index < 5000 ? "edit" : "place"));
    most = Math.max(most, looks);
  }

  expect(most, "looks for one message").toBe(1);
});
