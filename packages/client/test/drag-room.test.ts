import { type ClientMessage, decodeClientMessage } from "@sanguine.build/proto/v1";
import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { secret, signByHand } from "../../access/test/by-hand.ts";
import { becomes, openWorld, settle, type World } from "../../room/test/harness.ts";
import { drawingOn, type OpenDrawing } from "../src/drawing/open.ts";
import { openPasses } from "../src/passes.ts";
import { closedTabsOf, newWires } from "./harness.ts";

const inkAt = (x: number) => JSON.stringify({ x, y: 0, color: "red", width: 2, d: "M0 0L3 4" });
const by = { x: 12, y: 0 };

type Look = {
  readonly marks: ReturnType<OpenDrawing["marks"]>;
  readonly drags: ReturnType<OpenDrawing["drags"]>;
};

async function visitor(here: World, id: string, rights?: () => string) {
  const { tab, device, problems } = newWires();
  const { clock, rooms } = here;
  const visited: Array<[string | undefined, number | undefined]> = [];
  const looks: Array<Look> = [];
  const said: Array<ClientMessage> = [];

  const passes =
    rights &&
    openPasses({
      clock,
      report: tab.report,
      random: tab.random,
      getPass: async () => {
        const iat = Math.floor(clock.now() / 1000);

        return signByHand({
          ...{ sub: id, name: id, canvas: "canvas", scope: rights() },
          ...{ iat, exp: iat + 4, ...(await rooms.reached("canvas")) },
        });
      },
    });

  let cut: () => void;
  let connections = 0;

  const drawing: OpenDrawing = await drawingOn(
    {
      ...tab,
      clock,
      passes,
      closedTabs: closedTabsOf({ records: new Map(), locks: new Set() }),
      connect: ({ opened, received, closed }) => {
        const seat = rooms.join("canvas", {
          ...(passes ? null : { sender: { id } }),
          send: (message) => {
            queueMicrotask(() => {
              received(message);
            });
          },
          close: () => {
            queueMicrotask(closed);
          },
        });

        connections += 1;
        cut = () => {
          seat.leave();
          closed();
        };

        queueMicrotask(opened);

        return {
          send: (bytes) => {
            const message = decodeClientMessage(bytes);

            expect.assert(message.ok);
            said.push(message.value);
            seat.receive(bytes);
          },
          close: seat.leave,
        };
      },
    },
    {
      onChange: () => {
        const first = drawing.marks()[0];

        looks.push({ marks: drawing.marks(), drags: drawing.drags() });
        visited.push([first?.ink, first && drawing.drags().get(first.id)?.x]);
      },
    },
  );

  onTestFinished(drawing.close);
  await becomes(() => drawing.state().isSaved, true);
  expect(problems).toEqual([]);

  return {
    ...{ drawing, device, visited, looks, said },
    cut: () => cut(),
    connections: () => connections,
  };
}

async function withMarks(here: World, rights?: () => string) {
  const ann = await visitor(here, "ann", rights);
  const ben = await visitor(here, "ben");
  const { ids, saved } = ann.drawing.addAll([inkAt(0), inkAt(20)]);

  await saved;
  await becomes(() => ben.drawing.marks().map((mark) => mark.ink), [inkAt(0), inkAt(20)]);

  return { ann, ben, ids };
}

async function together(here: World, rights?: () => string) {
  const { ann, ben, ids } = await withMarks(here, rights);
  ann.drawing.showDrag(ids, by);
  await becomes(() => ben.drawing.drags().size, 2);
  here.clock.pass(60);
  await becomes(() => ben.drawing.drags().size, 2);
  expect([...ben.drawing.drags().values()]).toEqual([by, by]);
  expect(here.batches).toHaveLength(1);

  const drop = () => {
    const saving = ann.drawing.saveAll(ids.map((id, at) => ({ id, ink: inkAt(at * 20 + 12) })));

    ann.drawing.showDrag(ids, null);

    return saving;
  };

  return { ann, ben, ids, drop };
}

test.each(["saved", "refused"] as const)(
  "a group stays in the other tab's hand until the drop is %s",
  async (answer) => {
    const here = openWorld();
    const { ann, ben, drop } = await together(here);
    const held = Promise.withResolvers<void>();
    onTestFinished(() => held.resolve());
    here.answer(async (batch, store) => {
      await held.promise;

      return answer === "saved" ? store(batch) : { tag: "failed", reason: "too_large" };
    });
    const saving = drop();
    const done = answer === "saved" ? saving : expect(saving).rejects.toThrow();

    await becomes(() => here.batches.length, 2);
    here.clock.pass(120);
    await settle();
    expect(ann.drawing.state().isSaved).toBe(false);
    expect(ben.drawing.drags().size).toBe(2);
    ben.visited.length = 0;
    held.resolve();
    await done;
    here.clock.pass(60);
    await becomes(() => ben.drawing.drags().size, 0);
    const start = answer === "saved" ? 12 : 0;
    expect(ben.visited).toContainEqual([inkAt(start), undefined]);
    expect(ben.visited).not.toContainEqual([inkAt(12), by.x]);

    if (answer === "saved") {
      expect(ben.visited).not.toContainEqual([inkAt(0), undefined]);
    }

    const { drawing } = await visitor(here, "cem");
    expect(drawing.marks().map((mark) => mark.ink)).toEqual([inkAt(start), inkAt(20 + start)]);
    expect(drawing.drags().size).toBe(0);
    expect(drawing.marks()).toEqual(ben.drawing.marks());
    expect(ann.drawing.marks()).toEqual(ben.drawing.marks());
  },
);

test.each(["cancel", "no space", "disconnect"])(
  "a group drag leaves no trace after %s",
  async (reason) => {
    const here = openWorld();
    const { ann, ben, ids, drop } = await together(here);

    if (reason === "cancel") {
      ann.drawing.showDrag(ids, null);
    } else if (reason === "no space") {
      ann.device.isFull = true;
      await expect(drop()).rejects.toThrow();
    } else {
      ann.cut();
    }

    await settle();
    here.clock.pass(60);
    await becomes(() => ben.drawing.drags().size, 0);

    if (reason === "disconnect") {
      here.clock.pass(2000);
      await becomes(ann.connections, 2);
      await becomes(() => ann.drawing.state().why, null);
      expect(ann.drawing.state().isSaved).toBe(true);
    }

    expect(ben.drawing.marks().map((mark) => mark.ink)).toEqual([inkAt(0), inkAt(20)]);
    expect(here.batches).toHaveLength(1);
    expect(ben.visited.some(([ink]) => ink === inkAt(12))).toBe(false);
  },
);

test("a new view-only pass takes the selection out of every hand without a reconnect", async () => {
  const here = openWorld({ passes: { secrets: [secret], watches: true, reach: "this_computer" } });
  let scope = "view edit";
  const { ann, ben, ids } = await together(here, () => scope);

  scope = "view";
  here.clock.pass(2000);
  await becomes(() => ann.drawing.state().why, "view_only");
  here.clock.pass(60);
  await becomes(() => ben.drawing.drags().size, 0);
  ann.drawing.showDrag(ids, by);
  here.clock.pass(120);
  await settle();
  expect(ben.drawing.drags().size).toBe(0);
  expect(ann.connections()).toBe(1);
  expect(here.batches).toHaveLength(1);
});

test("losing the connection during a drop leaves one saved move and no jump back", async () => {
  const here = openWorld();
  const { ann, ben, drop } = await together(here);
  const held = Promise.withResolvers<void>();
  onTestFinished(() => held.resolve());
  here.answer(async (batch, store) => {
    await held.promise;

    return store(batch);
  });

  const saving = drop();
  await becomes(() => here.batches.length, 2);
  ben.visited.length = 0;
  ann.cut();
  await becomes(() => ann.drawing.state().why, "offline");
  here.clock.pass(120);
  await settle();
  expect(ben.drawing.drags().size).toBe(2);
  held.resolve();
  await becomes(() => ben.drawing.drags().size, 0);
  expect(ben.visited).not.toContainEqual([inkAt(0), undefined]);
  expect(ben.visited).not.toContainEqual([inkAt(12), by.x]);
  expect(ben.drawing.marks().map((mark) => mark.ink)).toEqual([inkAt(12), inkAt(32)]);

  here.clock.pass(2000);
  await becomes(ann.connections, 2);
  await saving;
  await becomes(() => ann.drawing.state().isSaved, true);
  expect(ann.drawing.marks()).toEqual(ben.drawing.marks());
  expect(ann.drawing.drags().size).toBe(0);
  expect(here.batches).toHaveLength(2);
});

test("a drop behind a full edit window stays in view until it can be saved", async () => {
  const here = openWorld();
  const { ann, ben, ids } = await withMarks(here);
  const [one, two] = ids;

  expect.assert(one && two);
  ann.drawing.showDrag([one], by);
  await becomes(() => ben.drawing.drags().get(one), by);
  ben.visited.length = 0;
  const held = Promise.withResolvers<void>();
  onTestFinished(() => held.resolve());
  here.answer(async (batch, store) => {
    await held.promise;

    return store(batch);
  });

  const waiting = Promise.allSettled(
    Array.from({ length: 64 }, (_, i) => ann.drawing.save(two, inkAt(30 + i))),
  );

  await becomes(() => ann.device.kept?.edits.filter(({ state }) => state === "sent").length, 64);

  const drop = ann.drawing.save(one, inkAt(12)).catch((error: unknown) => error);
  ann.drawing.showDrag([one], null);
  await becomes(() => ann.device.kept?.edits.at(-1)?.state, "open");
  await settle();
  here.clock.pass(120);
  await settle();
  expect(ben.drawing.drags().get(one)).toEqual(by);
  expect(ben.drawing.marks()[0]?.ink).toBe(inkAt(0));
  held.resolve();
  expect((await waiting).filter((result) => result.status !== "fulfilled")).toEqual([]);
  expect(await drop).toBeUndefined();
  await becomes(() => ben.drawing.drags().size, 0);
  expect(ben.visited).not.toContainEqual([inkAt(0), undefined]);
  expect(ben.visited).not.toContainEqual([inkAt(12), by.x]);
  expect(ben.drawing.marks().map((mark) => mark.ink)).toEqual([inkAt(12), inkAt(93)]);
});

test("two tabs can move the same mark and let go separately", async () => {
  const here = openWorld();
  const { ann, ben, ids } = await withMarks(here);
  const { drawing: other } = await visitor(here, "ann");
  const [id] = ids;

  expect.assert(id);
  ann.drawing.showDrag([id], by);
  await becomes(() => other.drags().get(id), by);
  await becomes(() => ben.drawing.drags().get(id), by);
  expect(ann.drawing.drags().size).toBe(0);
  const opposite = { x: -17, y: 2 };
  other.showDrag([id], opposite);
  await settle();
  here.clock.pass(60);
  await becomes(() => ben.drawing.drags().get(id), opposite);
  expect(ann.drawing.drags().get(id)).toEqual(opposite);
  expect(other.drags().get(id)).toEqual(by);
  other.showDrag([id], null);
  await settle();
  here.clock.pass(60);
  await becomes(() => ben.drawing.drags().get(id), by);
  expect(ann.drawing.drags().size).toBe(0);
  const saved = ann.drawing.save(id, inkAt(12));
  ann.drawing.showDrag([id], null);
  await saved;

  for (const drawing of [ben.drawing, other]) {
    await becomes(() => drawing.drags().size, 0);
    expect(drawing.marks()[0]?.ink).toBe(inkAt(12));
  }

  expect(here.batches).toHaveLength(2);
});

type Visitor = Awaited<ReturnType<typeof visitor>>;

const view = ({ drawing }: Pick<Visitor, "drawing">, id: string) => [
  drawing.marks()[0]?.ink,
  drawing.drags().get(id)?.x,
];

const lastDrag = ({ said }: Visitor) =>
  said
    .flatMap(({ kind }) => (kind.case === "drag" ? [kind.value] : []))
    .map(({ nextEdit, fields }) => [nextEdit, fields.length ? "place" : "end"])
    .at(-1);

const editsSaid = ({ said }: Visitor) => said.filter(({ kind }) => kind.case === "edit").length;

async function rounds({ clock }: World): Promise<void> {
  for (let round = 0; round < 2; round += 1) {
    await settle();
    clock.pass(60);
  }

  await settle();
}

function holdNext(here: World, answer: "saved" | "refused"): () => void {
  const held = Promise.withResolvers<void>();
  let isNext = true;

  onTestFinished(() => held.resolve());
  here.answer(async (batch, store) => {
    if (!isNext) {
      return store(batch);
    }

    isNext = false;
    await held.promise;

    return answer === "saved" ? store(batch) : { tag: "failed", reason: "too_large" };
  });

  return () => held.resolve();
}

async function agrees(here: World, visitors: ReadonlyArray<Visitor>, id: string, x: number) {
  await rounds(here);

  for (const each of [...visitors, await visitor(here, "cem")]) {
    await becomes(() => view(each, id), [inkAt(x), undefined]);
  }
}

async function bothDrag(here: World, answer: "saved" | "refused") {
  const { ann, ben, ids } = await withMarks(here);
  const [id] = ids;

  expect.assert(id);
  ann.drawing.showDrag([id], by);
  await becomes(() => view(ben, id), [inkAt(0), 12]);
  ben.drawing.showDrag([id], { x: 7, y: 0 });
  await rounds(here);
  await becomes(() => view(ann, id), [inkAt(0), 7]);

  const letAnswer = holdNext(here, answer);
  const saving = ann.drawing.save(id, inkAt(12));
  const done = answer === "saved" ? saving : expect(saving).rejects.toThrow();

  ann.drawing.showDrag([id], null);
  await becomes(() => here.batches.length, 2);
  await rounds(here);
  expect(ann.drawing.state().isSaved).toBe(false);

  return { ann, ben, id, letAnswer, done };
}

test.each(["saved", "refused"] as const)(
  "a drop that is %s late leaves the other person's drag of the same mark in place",
  async (answer) => {
    const here = openWorld();
    const { ann, ben, id, letAnswer, done } = await bothDrag(here, answer);
    const start = answer === "saved" ? 12 : 0;

    expect(view(ann, id)).toEqual([inkAt(12), 7]);
    expect(view(ben, id)).toEqual([inkAt(0), 12]);
    ben.visited.length = 0;
    letAnswer();
    await done;
    await rounds(here);
    await becomes(() => view(ben, id), [inkAt(start), undefined]);
    await becomes(() => view(ann, id), [inkAt(start), 7]);
    expect(ben.visited).not.toContainEqual([inkAt(12), 12]);

    if (answer === "saved") {
      expect(ben.visited).not.toContainEqual([inkAt(0), undefined]);
    }

    ben.drawing.showDrag([id], { x: 9, y: 0 });
    await rounds(here);
    await becomes(() => view(ann, id), [inkAt(start), 9]);
    ann.visited.length = 0;
    const last = ben.drawing.save(id, inkAt(start + 9));

    ben.drawing.showDrag([id], null);
    await last;
    await agrees(here, [ann, ben], id, start + 9);
    expect(ann.visited).not.toContainEqual([inkAt(start + 9), 9]);
    expect(here.batches).toHaveLength(3);
  },
);

test.each(["saved", "refused"] as const)(
  "two drops of the same mark that cross end in one place when the first is %s",
  async (answer) => {
    const here = openWorld();
    const { ann, ben, id, letAnswer, done } = await bothDrag(here, answer);
    const other = ben.drawing.save(id, inkAt(7));

    ben.drawing.showDrag([id], null);
    await becomes(() => editsSaid(ben), 1);
    await becomes(() => lastDrag(ben), [2, "end"]);
    await rounds(here);
    expect(here.batches).toHaveLength(2);
    letAnswer();
    await done;
    await other;
    await agrees(here, [ann, ben], id, 7);
    expect(here.batches).toHaveLength(3);
  },
);

test.each([
  ["saved", "let go", "before"],
  ["saved", "let go", "after"],
  ["saved", "dropped", "before"],
  ["saved", "dropped", "after"],
  ["refused", "let go", "before"],
  ["refused", "let go", "after"],
  ["refused", "dropped", "before"],
  ["refused", "dropped", "after"],
] as const)(
  "a mark taken again before its drop is %s, and %s %s that answer, leaves no drag behind",
  async (answer, how, when) => {
    const here = openWorld();
    const { ann, ben, ids } = await withMarks(here);
    const [id] = ids;

    expect.assert(id);
    ann.drawing.showDrag([id], by);
    await becomes(() => view(ben, id), [inkAt(0), 12]);
    ben.visited.length = 0;

    const letAnswer = holdNext(here, answer);
    const saving = ann.drawing.save(id, inkAt(12));
    const done = answer === "saved" ? saving : expect(saving).rejects.toThrow();

    ann.drawing.showDrag([id], null);
    await becomes(() => here.batches.length, 2);
    ann.drawing.showDrag([id], { x: 5, y: 0 });
    await becomes(() => lastDrag(ann), [3, "place"]);
    await rounds(here);

    const start = answer === "saved" ? 12 : 0;
    const from = when === "before" ? 12 : start;
    const saves: Array<Promise<void>> = [];

    const finish = async () => {
      if (how === "dropped") {
        saves.push(ann.drawing.save(id, inkAt(from + 5)));
      }

      ann.drawing.showDrag([id], null);
      await becomes(() => editsSaid(ann), how === "dropped" ? 3 : 2);
      await becomes(() => lastDrag(ann), [how === "dropped" ? 4 : 3, "end"]);
      await rounds(here);
    };

    if (when === "before") {
      await finish();
      expect(here.batches).toHaveLength(2);
    }

    letAnswer();
    await done;

    if (when === "after") {
      await rounds(here);
      await becomes(() => view(ben, id), [inkAt(start), 5]);
      expect(ben.visited).not.toContainEqual([inkAt(0), undefined]);
      await finish();
    }

    await Promise.all(saves);
    await agrees(here, [ann, ben], id, how === "dropped" ? from + 5 : start);
    expect(ben.visited).not.toContainEqual([inkAt(12), 12]);

    if (how === "dropped") {
      expect(ben.visited).not.toContainEqual([inkAt(from + 5), 5]);
    }

    expect(here.batches).toHaveLength(how === "dropped" ? 3 : 2);
  },
);

const place = object({ x: number() });

const offsets = ({ marks, drags }: Look, ids: ReadonlyArray<string>) =>
  ids.map((id, at) => {
    const ink = marks.find((mark) => mark.id === id)?.ink ?? expect.fail("the mark is gone");

    return parse(place, JSON.parse(ink)).x + (drags.get(id)?.x ?? 0) - at * 20;
  });

const looksNow = ({ drawing }: Visitor): Look => ({
  marks: drawing.marks(),
  drags: drawing.drags(),
});

const looksWith = ({ looks }: Visitor, ids: ReadonlyArray<string>, offset: number) =>
  looks.map((look) => offsets(look, ids)).filter((each) => each.includes(offset));

test("control: without an earlier drop, a second drag that is cancelled goes back at once", async () => {
  const here = openWorld();
  const { ann, ben, ids } = await withMarks(here);

  for (const x of [12, 5]) {
    ann.drawing.showDrag(ids, { x, y: 0 });
    await rounds(here);
    await becomes(() => offsets(looksNow(ben), ids), [x, x]);
    ben.looks.length = 0;
    ann.drawing.showDrag(ids, null);
    await rounds(here);
    await becomes(() => ben.drawing.drags().size, 0);
    expect(looksWith(ben, ids, 0), "this test sees a mark that goes back").not.toEqual([]);
  }

  expect(here.batches).toHaveLength(1);
});

const retaken = [
  ["one mark", 1, 1],
  ["a group", 2, 2],
  ["one mark of a group", 2, 1],
] as const;

test.each(
  retaken.flatMap(([what, dropped, again]) =>
    (["cancelled", "disconnected"] as const).flatMap((how) =>
      (["saved", "refused"] as const).map((answer) => ({ what, dropped, again, how, answer })),
    ),
  ),
)(
  "$what taken again and $how before the sent drop is $answer does not go back early",
  async ({ dropped, again, how, answer }) => {
    const here = openWorld();
    const { ann, ben, ids } = await withMarks(here);
    const hand = ids.slice(0, dropped);
    const second = ids.slice(0, again);
    const held = Promise.withResolvers<void>();

    onTestFinished(() => held.resolve());
    ann.drawing.showDrag(hand, by);
    await rounds(here);
    await becomes(
      () => offsets(looksNow(ben), hand),
      hand.map(() => 12),
    );
    ben.looks.length = 0;
    here.answer(async (batch, store) => {
      await held.promise;

      return answer === "saved" ? store(batch) : { tag: "failed", reason: "too_large" };
    });

    const ended = Promise.allSettled([
      ann.drawing.saveAll(hand.map((id, at) => ({ id, ink: inkAt(at * 20 + 12) }))),
    ]);

    ann.drawing.showDrag(hand, null);
    await becomes(() => here.batches.length, 2);
    await becomes(() => ann.device.kept?.edits.at(-1)?.state, "sent");
    ann.drawing.showDrag(second, { x: 5, y: 0 });
    await becomes(() => lastDrag(ann), [3, "place"]);
    await rounds(here);

    if (how === "cancelled") {
      ann.drawing.showDrag(second, null);
      await becomes(() => lastDrag(ann), [3, "end"]);
    } else {
      ann.cut();
      await becomes(() => ann.drawing.state().why, "offline");
    }

    await rounds(here);
    expect(here.batches, "the drop has no answer yet").toHaveLength(2);
    expect(looksWith(ben, hand, 0), "no jump back before the answer").toEqual([]);
    expect(offsets(looksNow(ben), hand)).not.toContain(0);

    held.resolve();
    await rounds(here);

    if (how === "disconnected") {
      here.clock.pass(2000);
      await becomes(ann.connections, 2);
      await becomes(() => ann.drawing.state().why, null);
    }

    const [{ status }] = await ended;
    const end = answer === "saved" ? 12 : 0;

    expect(status).toBe(answer === "saved" ? "fulfilled" : "rejected");
    await rounds(here);

    for (const each of [ann, ben, await visitor(here, "cem")]) {
      await becomes(() => each.drawing.drags().size, 0);
      await becomes(
        () => offsets(looksNow(each), ids),
        ids.map((_, at) => (at < dropped ? end : 0)),
      );
    }

    expect(looksWith(ben, hand, 24), "the first drag never counts twice").toEqual([]);

    if (answer === "saved") {
      expect(looksWith(ben, hand, 0), "no jump back after the answer").toEqual([]);
    } else {
      expect(looksWith(ben, hand, 0), "the refusal takes the mark back").not.toEqual([]);
    }
  },
);

test("a second drop that never left the page does not take the mark back before the first is saved", async () => {
  const here = openWorld();
  const { ann, ben, ids } = await withMarks(here);
  const [id] = ids;

  expect.assert(id);
  ann.drawing.showDrag([id], by);
  await rounds(here);
  await becomes(() => view(ben, id), [inkAt(0), 12]);
  ben.looks.length = 0;

  const letAnswer = holdNext(here, "saved");
  const first = Promise.allSettled([ann.drawing.save(id, inkAt(12))]);

  ann.drawing.showDrag([id], null);
  await becomes(() => here.batches.length, 2);
  await becomes(() => lastDrag(ann), [3, "end"]);
  ann.drawing.showDrag([id], { x: 5, y: 0 });
  await becomes(() => lastDrag(ann), [3, "place"]);
  await rounds(here);
  await becomes(() => view(ben, id), [inkAt(0), 5]);

  const writing = Promise.withResolvers<void>();
  const asked = ann.device.asked;

  onTestFinished(() => writing.resolve());
  ann.device.slow = writing.promise;

  const second = Promise.allSettled([ann.drawing.save(id, inkAt(17))]);

  ann.drawing.showDrag([id], null);
  await becomes(() => ann.device.asked, asked + 1);
  ann.device.isFull = true;
  writing.resolve();
  await becomes(() => lastDrag(ann), [4, "end"]);
  await rounds(here);
  expect(
    ann.device.kept?.edits.map(({ edit, state }) => [edit.number, state]),
    "only the first drop went out",
  ).toEqual([
    [2, "sent"],
    [3, "open"],
  ]);
  expect(editsSaid(ann)).toBe(2);
  expect(looksWith(ben, [id], 0), "no jump back while the page is here").toEqual([]);

  ann.cut();
  await becomes(() => ann.drawing.state().why, "offline");
  await rounds(here);
  expect(here.batches, "the first drop has no answer yet").toHaveLength(2);
  expect(looksWith(ben, [id], 0), "no jump back before the answer").toEqual([]);

  letAnswer();
  await rounds(here);
  await becomes(() => view(ben, id), [inkAt(12), undefined]);
  expect(looksWith(ben, [id], 0), "no jump back after the answer").toEqual([]);

  ann.device.isFull = false;
  here.clock.pass(2000);
  await becomes(ann.connections, 2);
  await becomes(() => ann.drawing.state().why, null);
  expect([...(await first), ...(await second)].map(({ status }) => status)).toEqual([
    "fulfilled",
    "fulfilled",
  ]);
  await agrees(here, [ann, ben], id, 17);
  expect(here.batches).toHaveLength(3);
});
