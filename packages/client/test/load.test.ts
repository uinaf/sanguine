import { expect, onTestFinished, test } from "vite-plus/test";

import { settle, trappingCore } from "../../room/test/harness.ts";
import { openCopies, openOn } from "../src/inside.ts";
import { entries, newDevice, newWires, sees, welcome } from "./harness.ts";
import { Plan, stored, Task, task } from "./plan.ts";

const one = stored(task("one"));
const two = stored(task("two"));

async function page(random = 0.5, shared = false) {
  const fault = { at: 1 };

  const wires = newWires(
    newDevice(),
    () =>
      trappingCore((input) => {
        if (input.case !== "load") {
          return false;
        }

        const { after, entries: rows } = input.value;

        return after < fault.at && fault.at <= after + rows.length;
      }),
    () => random,
  );

  const canvas = await openOn(
    Plan,
    "plan-1",
    shared ? { ...wires.tab, copies: openCopies(Plan) } : wires.tab,
  );

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const again = async (ms: number) => {
    const index = wires.lines.length;

    wires.clock.pass(ms - 1);
    await settle();
    expect(wires.lines).toHaveLength(index);
    wires.clock.pass(1);

    return wires.line(index);
  };

  return { ...wires, canvas, fault, again, why: () => canvas.saveState().why };
}

test.for([0.25, 0.75])(
  "the same entry twice slows the page down, with jitter %s",
  async (random) => {
    const { line, canvas, why, again, problems } = await page(random);
    let server = await line(0);

    const windows = [
      [0, 2000],
      [2000, 4000],
      [4000, 8000],
      [8000, 16_000],
      [16_000, 32_000],
      [32_000, 60_000],
      [32_000, 60_000],
    ] as const;

    for (const [index, [low, high]] of windows.entries()) {
      server.tell(welcome(1));
      server.tell(entries(0, one));
      await sees(() => problems.length, index + 1);
      expect(why()).toBe(index === 0 ? "offline" : "cannot_load");
      expect(canvas.list(Task)).toHaveLength(0);
      server = await again(low + random * (high - low));
    }
  },
);

test("a batch does not identify an entry, and a restore starts a new count", async () => {
  const { line, why, again, problems, fault } = await page();
  let server = await line(0);

  fault.at = 2;

  for (const [index, history] of ["first", "first", "first", "second", "second"].entries()) {
    server.tell(welcome(2, "A", history));
    server.tell(entries(0, one, two));
    await sees(() => problems.length, index + 1);
    const repeated = index === 2;

    expect(why()).toBe(repeated ? "cannot_load" : "offline");
    server = await again(repeated ? 3000 : 1000);
  }
});

test("two different saved entries stopping a shared core do not count together", async () => {
  const { line, why, again, problems, fault } = await page(0.5, true);
  let server = await line(0);

  for (const [index, at] of [1, 2, 2].entries()) {
    fault.at = at;
    server.tell(welcome(2));
    server.tell(entries(0, one));

    if (at === 2) {
      server.tell(entries(1, two));
    }

    await sees(() => problems.length, index + 1);
    expect(why()).toBe(index === 2 ? "cannot_load" : "offline");
    server = await again(index === 2 ? 3000 : 1000);
  }
});

test("a page keeps the old picture and its edit until it reads past the stop", async () => {
  const { line, why, again, problems, fault, canvas, device } = await page();
  const server = await line(0);

  fault.at = 2;
  server.tell(welcome(1));
  server.tell(entries(0, one));
  await canvas.loaded;
  void canvas.edit(Task.create({ title: "mine" }));
  await sees(() => device.kept?.edits.length, 1);
  const pending = device.kept?.edits[0]?.edit;

  server.tell(entries(1, two));
  await sees(() => problems.length, 1);
  const next = await again(1000);

  next.tell(welcome(2));
  next.tell(entries(0, one, two));
  await sees(why, "cannot_load");
  expect(canvas.saveState()).toMatchObject({ state: "on_this_device", waiting: 1 });
  expect(
    canvas
      .list(Task)
      .map(({ title }) => title)
      .toSorted(),
  ).toEqual(["mine", "one"]);
  expect(device.kept?.edits[0]?.edit).toEqual(pending);

  fault.at = 0;
  const repaired = await again(3000);

  repaired.tell(welcome(2));
  await settle();
  expect(why()).toBe("cannot_load");
  repaired.tell(entries(0, one, two));
  await sees(why, null);
  expect(canvas.list(Task)).toHaveLength(3);
  expect(device.kept?.edits[0]?.edit).toEqual(pending);
  repaired.cut();
  await settle();
  await again(1000);
});

test("a network cut does not count as a trap, and R4 opens the readable prefix", async () => {
  const { line, why, again, problems, canvas } = await page();
  const first = await line(0);

  first.cut();
  await settle();

  for (const index of [1, 2]) {
    const server = await again(1000);

    server.tell(welcome(1));
    server.tell(entries(0, one));
    await sees(() => problems.length, index);
    expect(why()).toBe(index === 1 ? "offline" : "cannot_load");
  }

  const older = await again(3000);

  older.tell(welcome(0, "A", "history", "ann", 1));
  await canvas.loaded;
  expect(why()).toBe("read_only");
  expect(canvas.saveState().isOlder).toBe(true);
});
