import { randomUUID } from "node:crypto";

import { decodeServerMessage } from "@sanguine.build/proto/v1";
import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { becomes, joined, openWorld, settle, type World } from "../../room/test/harness.ts";
import { drawingOn, type OpenDrawing } from "../src/drawing/open.ts";
import type { Point } from "../src/editor/ink.ts";
import { closedTabsOf, newWires } from "./harness.ts";

const roundMs = 60;
const inkAt = (x: number) => JSON.stringify({ x, y: 0, color: "red", width: 2, d: "M0 0L3 4" });
const position = object({ x: number() });
const xOf = (ink: string): number => parse(position, JSON.parse(ink)).x;
const right = (x: number): Point => ({ x, y: 0 });

function newWire() {
  let isHeld = false;
  let waiting: Array<() => void> = [];

  return {
    pass: (deliver: () => void): void => {
      if (isHeld) {
        waiting.push(deliver);
      } else {
        deliver();
      }
    },
    hold: (): void => {
      isHeld = true;
    },
    waiting: (): number => waiting.length,
    next: (): void => waiting.shift()?.(),
    lose: (): void => {
      waiting = [];
      isHeld = false;
    },
    open: (): void => {
      isHeld = false;
    },
  };
}

type Wire = ReturnType<typeof newWire>;

async function drain({ clock }: World, wire: Wire): Promise<void> {
  while (wire.waiting() > 0) {
    wire.next();
    await settle();
    clock.pass(roundMs);
    await settle();
  }

  wire.open();
}

async function rounds({ clock }: World, count = 2): Promise<void> {
  for (let round = 0; round < count; round += 1) {
    await settle();
    clock.pass(roundMs);
  }

  await settle();
}

async function visitor(here: World, id: string) {
  const { tab, device, problems } = newWires();
  const [up, down] = [newWire(), newWire()];
  const heard: Array<string> = [];
  const seen: Array<ReadonlyMap<string, number>> = [];
  const socket = { waiting: 0 };
  let connections = 0;
  let cut: () => void;

  const look = (): ReadonlyMap<string, number> =>
    new Map(
      drawing
        .marks()
        .flatMap((mark) =>
          mark.ink === ""
            ? []
            : [[mark.id, xOf(mark.ink) + (drawing.drags().get(mark.id)?.x ?? 0)] as const],
        ),
    );

  const drawing: OpenDrawing = await drawingOn(
    {
      ...tab,
      clock: here.clock,
      closedTabs: closedTabsOf({ records: new Map(), locks: new Set() }),
      connect: ({ opened, received, closed }) => {
        let isOver = false;

        const seat = here.rooms.join("canvas", {
          sender: { id },
          send: (bytes) => {
            down.pass(() => {
              queueMicrotask(() => {
                if (!isOver) {
                  const message = decodeServerMessage(bytes);

                  heard.push(message.ok ? message.value.kind.case : "unreadable");
                  received(bytes);
                }
              });
            });
          },
          close: () => {
            queueMicrotask(closed);
          },
        });

        connections += 1;
        cut = () => {
          isOver = true;
          up.lose();
          down.lose();
          seat.leave();
          closed();
        };

        queueMicrotask(opened);

        return {
          get bufferedAmount() {
            return socket.waiting;
          },
          send: (bytes) => {
            const copy = bytes.slice();

            up.pass(() => {
              seat.receive(copy);
            });
          },
          close: seat.leave,
        };
      },
    },
    { onChange: () => seen.push(look()) },
  );

  onTestFinished(drawing.close);
  await becomes(() => drawing.state().isSaved, true);
  expect(problems).toEqual([]);

  return {
    ...{ drawing, device, up, down, heard, seen, look, socket },
    cut: () => cut(),
    connections: () => connections,
  };
}

type Visitor = Awaited<ReturnType<typeof visitor>>;

const offsets = (at: ReadonlyMap<string, number>, ids: ReadonlyArray<string>, all = ids) =>
  ids.map((id) => (at.get(id) ?? Number.NaN) - all.indexOf(id) * 20);

const torn = ({ seen }: Visitor, ids: ReadonlyArray<string>, all = ids) =>
  seen.map((at) => offsets(at, ids, all)).filter((each) => new Set(each).size > 1);

const same = (ids: ReadonlyArray<string>, x: number) => ids.map(() => x);

const becomesAt = (who: Visitor, ids: ReadonlyArray<string>, x: number) =>
  becomes(() => offsets(who.look(), ids), same(ids, x));

async function group(count = 3, here = openWorld()) {
  const [ann, ben] = [await visitor(here, "ann"), await visitor(here, "ben")];

  const { ids, saved } = ann.drawing.addAll(
    Array.from({ length: count }, (_, at) => inkAt(at * 20)),
  );

  await saved;
  await becomesAt(ben, ids, 0);
  ben.seen.length = 0;

  return { here, ann, ben, ids };
}

async function held(count = 3) {
  const all = await group(count);

  all.ann.drawing.showDrag(all.ids, right(12));
  await rounds(all.here);
  await becomesAt(all.ben, all.ids, 12);
  all.ben.seen.length = 0;

  return all;
}

async function slowly(here: World, { up }: Visitor, act: () => void): Promise<void> {
  up.hold();
  act();
  await becomes(() => up.waiting() > 0, true);
  await settle();
  await drain(here, up);
  await rounds(here);
}

test("control: this test sees a torn group when only one mark moves", async () => {
  const { here, ann, ben, ids } = await group();

  ann.drawing.showDrag(ids.slice(0, 1), right(12));
  await rounds(here);
  await becomes(() => offsets(ben.look(), ids), [12, 0, 0]);
  expect(torn(ben, ids)).toContainEqual([12, 0, 0]);
});

test.each([3, 32])("the first place of %d marks comes to others as one", async (count) => {
  const { here, ann, ben, ids } = await group(count);

  await slowly(here, ann, () => ann.drawing.showDrag(ids, right(12)));
  await becomesAt(ben, ids, 12);
  expect(torn(ben, ids)).toEqual([]);
});

test("each next place of a group comes to others as one", async () => {
  const { here, ann, ben, ids } = await held();

  for (const x of [20, 31, 47]) {
    await slowly(here, ann, () => ann.drawing.showDrag(ids, right(x)));
    await becomesAt(ben, ids, x);
  }

  expect(torn(ben, ids)).toEqual([]);
});

test("a reader who gets one message at a time never has a part of a group", async () => {
  const { here, ann, ben, ids } = await held();

  ben.down.hold();
  ann.drawing.showDrag(ids, right(20));
  await rounds(here);
  await drain(here, ben.down);
  await becomesAt(ben, ids, 20);
  expect(torn(ben, ids)).toEqual([]);
});

test("a cancelled group goes back as one", async () => {
  const { here, ann, ben, ids } = await held();

  await slowly(here, ann, () => ann.drawing.showDrag(ids, null));
  await becomesAt(ben, ids, 0);
  expect(torn(ben, ids)).toEqual([]);
  expect(here.batches, "nothing was saved").toHaveLength(1);
});

test("when one mark leaves the hand, the others stay together", async () => {
  const { here, ann, ben, ids } = await held();
  const rest = ids.slice(0, 2);

  await slowly(here, ann, () => ann.drawing.showDrag(rest, right(20)));
  await becomes(() => offsets(ben.look(), ids), [20, 20, 0]);
  expect(torn(ben, rest, ids)).toEqual([]);
});

test("when somebody erases one mark, the others stay together", async () => {
  const { here, ann, ben, ids } = await held();
  const rest = ids.slice(0, 2);
  const [last = ""] = ids.slice(2);

  await ben.drawing.save(last, "");
  await becomes(() => ann.look().has(last), false);
  await slowly(here, ann, () => ann.drawing.showDrag(rest, right(20)));
  await becomes(() => offsets(ben.look(), rest), [20, 20]);
  expect(ben.look().has(last)).toBe(false);
  expect(torn(ben, rest, ids)).toEqual([]);
});

test("a slow reader who missed rounds gets the group back as one", async () => {
  const { here, ann, ben, ids } = await held();
  let x = 12;

  ben.down.hold();

  for (let round = 0; round < 90; round += 1) {
    x += 1;
    ann.drawing.showDrag(ids, right(x));
    await settle();
    here.clock.pass(roundMs);
  }

  await settle();

  while (ben.down.waiting() > 0) {
    ben.down.next();
    await settle();
  }

  ben.down.open();
  await rounds(here);
  expect(ben.heard, "the state that this test is about").toContain("dragsOver");
  await slowly(here, ann, () => ann.drawing.showDrag(ids, right(x + 5)));
  await becomesAt(ben, ids, x + 5);
  expect(torn(ben, ids)).toEqual([]);
});

test("a page with a full socket skips the place of the whole group, and still ends it as one", async () => {
  const { here, ann, ben, ids } = await held();

  ann.socket.waiting = 8 * 1024;
  ann.drawing.showDrag(ids, right(20));
  await rounds(here);
  expect(offsets(ben.look(), ids)).toEqual(same(ids, 12));
  ann.socket.waiting = 0;
  await slowly(here, ann, () => ann.drawing.showDrag(ids, right(31)));
  await becomesAt(ben, ids, 31);
  ann.socket.waiting = 8 * 1024;
  await slowly(here, ann, () => ann.drawing.showDrag(ids, null));
  await becomesAt(ben, ids, 0);
  expect(torn(ben, ids)).toEqual([]);
});

test("a second hand on one mark tears nothing else, and gives it back", async () => {
  const { here, ann, ben, ids } = await held();
  const cem = await visitor(here, "cem");
  const [one = "", two = "", three = ""] = ids;
  const others = [one, three];

  await slowly(here, ann, () => ann.drawing.showDrag(ids, right(20)));
  await becomesAt(cem, ids, 20);
  cem.seen.length = 0;
  await slowly(here, ben, () => ben.drawing.showDrag([two], right(7)));
  await becomes(() => offsets(cem.look(), ids), [20, 7, 20]);
  await slowly(here, ben, () => ben.drawing.showDrag([two], null));
  await becomesAt(cem, ids, 20);
  await slowly(here, ann, () => ann.drawing.showDrag(ids, right(31)));
  await becomesAt(cem, ids, 31);
  expect(torn(cem, others, ids)).toEqual([]);
  expect(
    new Set(torn(cem, ids).map((each) => each.join())),
    "only the mark in the second hand was elsewhere",
  ).toEqual(new Set(["20,7,20"]));
});

test.each(["saved", "refused"] as const)(
  "a late drop that is %s ends the group as one",
  async (how) => {
    const { here, ann, ben, ids } = await held();
    const stored = Promise.withResolvers<void>();

    onTestFinished(() => stored.resolve());
    here.answer(async (batch, store) => {
      await stored.promise;

      return how === "saved" ? store(batch) : { tag: "failed", reason: "too_large" };
    });

    const saving = ann.drawing.saveAll(ids.map((id, at) => ({ id, ink: inkAt(at * 20 + 12) })));
    const done = how === "saved" ? saving : expect(saving).rejects.toThrow();

    ann.drawing.showDrag(ids, null);
    await becomes(() => here.batches.length, 2);
    await rounds(here);
    expect(offsets(ben.look(), ids), "the drop has no answer yet").toEqual(same(ids, 12));
    ben.down.hold();
    stored.resolve();
    await done;
    await rounds(here);
    await drain(here, ben.down);
    await becomesAt(ben, ids, how === "saved" ? 12 : 0);
    expect(ben.drawing.drags().size).toBe(0);
    expect(torn(ben, ids)).toEqual([]);

    const allowed = how === "saved" ? [12] : [12, 0];

    expect(
      ben.seen.flatMap((at) => offsets(at, ids)).filter((x) => !allowed.includes(x)),
      "no jump back after a saved drop, and nothing twice as far",
    ).toEqual([]);
  },
);

test.each(["saved", "refused"] as const)(
  "when a page leaves while its drop is stored, and the drop is %s, the group ends as one",
  async (how) => {
    const { here, ann, ben, ids } = await held();
    const stored = Promise.withResolvers<void>();
    const end = how === "saved" ? 12 : 0;

    onTestFinished(() => stored.resolve());
    here.answer(async (batch, store) => {
      await stored.promise;

      return how === "saved" ? store(batch) : { tag: "failed", reason: "too_large" };
    });

    const saving = ann.drawing.saveAll(ids.map((id, at) => ({ id, ink: inkAt(at * 20 + 12) })));
    const done = Promise.allSettled([saving]);

    ann.drawing.showDrag(ids, null);
    await becomes(() => here.batches.length, 2);
    ann.cut();
    await rounds(here);
    expect(ben.drawing.drags().size, "nobody knows yet if the drop is saved").toBe(3);
    expect(offsets(ben.look(), ids)).toEqual(same(ids, 12));

    ben.down.hold();
    stored.resolve();
    await becomes(() => ben.down.waiting() > 0, true);
    await rounds(here);
    await drain(here, ben.down);
    await becomesAt(ben, ids, end);
    await becomes(() => ben.drawing.drags().size, 0);
    expect(torn(ben, ids)).toEqual([]);
    expect(
      ben.seen.flatMap((at) => offsets(at, ids)).filter((x) => x !== 12 && x !== end),
      "no jump back after a saved drop, and nothing twice as far",
    ).toEqual([]);

    here.clock.pass(2000);
    await becomes(ann.connections, 2);

    const [answer] = await done;

    expect(answer.status).toBe(how === "saved" ? "fulfilled" : "rejected");

    if (answer.status === "rejected") {
      expect(answer.reason).toBeInstanceOf(Error);
    }

    await becomes(() => ann.drawing.state().why, null);
    await becomesAt(ann, ids, end);
    expect(offsets(ben.look(), ids), "the page that came back changes nothing").toEqual(
      same(ids, end),
    );
    await slowly(here, ann, () => ann.drawing.showDrag(ids, right(5)));
    await becomesAt(ben, ids, end + 5);
    expect(torn(ben, ids)).toEqual([]);
  },
);

test("a connection that breaks inside a group leaves no part of it, and the next one begins whole", async () => {
  const { here, ann, ben, ids } = await group();

  ann.up.hold();
  ann.drawing.showDrag(ids, right(12));
  await becomes(() => ann.up.waiting() > 0, true);
  await settle();
  ann.up.next();
  await rounds(here);
  ann.cut();
  await rounds(here);
  await becomesAt(ben, ids, 0);
  expect(torn(ben, ids)).toEqual([]);

  here.clock.pass(2000);
  await becomes(ann.connections, 2);
  await becomes(() => ann.drawing.state().why, null);
  await slowly(here, ann, () => ann.drawing.showDrag(ids, right(20)));
  await becomesAt(ben, ids, 20);
  expect(torn(ben, ids)).toEqual([]);
});

test("a full selection moves as one also with 160 readers", async () => {
  const { here, ann, ben, ids } = await group(32);

  for (let reader = 0; reader < 158; reader += 1) {
    await joined(here, `R${reader}`, { author: "bot" });
  }

  ben.seen.length = 0;

  for (const x of [12, 20]) {
    ann.drawing.showDrag(ids, right(x));
    await rounds(here, 3);
    await becomesAt(ben, ids, x);
  }

  expect(torn(ben, ids)).toEqual([]);
});

test(
  "a full selection moves and ends in one message each also in a full room of 512",
  { timeout: 60_000 },
  async () => {
    const { here, ann, ben, ids } = await group(32, openWorld({ newId: () => randomUUID() }));

    for (let reader = 0; reader < 510; reader += 1) {
      await joined(here, `R${reader}`, { author: "bot" });
    }

    ben.seen.length = 0;
    ben.heard.length = 0;

    for (const x of [12, 20]) {
      ann.drawing.showDrag(ids, right(x));
      await rounds(here, 3);
      await becomesAt(ben, ids, x);
    }

    ann.drawing.showDrag(ids, null);
    await rounds(here, 3);
    await becomesAt(ben, ids, 0);
    expect(ben.drawing.drags().size).toBe(0);
    expect(torn(ben, ids)).toEqual([]);
    expect(
      ben.heard.filter((kind) => kind === "drag"),
      "two places and one end",
    ).toHaveLength(3);
  },
);
