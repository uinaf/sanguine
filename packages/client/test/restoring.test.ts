import type { AnyCanvas } from "@sanguine.build/core/define";
import { expect, onTestFinished, test } from "vite-plus/test";

import { bytesOf, created, entry } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import { Drawing, Stroke } from "../src/drawing.ts";
import { openOn } from "../src/inside.ts";
import {
  entries,
  type Line,
  newCores,
  newDevice,
  newWires,
  notInLog,
  sees,
  sentOn,
  tellFound,
  welcome,
} from "./harness.ts";
import { Plan, stored, Task, task } from "./plan.ts";

type Log = ReadonlyArray<Uint8Array>;

const setBack = "The canvas was set back to an older version. This is not in it.";

const questionsOn = ({ said }: Line) =>
  said.flatMap(({ kind }) => (kind.case === "question" ? [kind.value] : []));

function greet(line: Line, history: string, log: Log): void {
  line.tell(welcome(log.length, "A", history));

  if (log.length > 0) {
    line.tell(entries(0, ...log));
  }
}

async function openRestoring<C extends AnyCanvas>(model: C, before: Log, after: Log) {
  const cores = newCores();
  const { tab, device, line, lines, clock } = newWires(newDevice(), cores.openCore);
  const canvas = await openOn(model, "canvas", tab);

  onTestFinished(() => canvas[Symbol.asyncDispose]());

  const first = await line(0);

  greet(first, "old", before);
  await canvas.loaded;

  const opening = cores.holdNext();

  const comeBack = async () => {
    clock.pass(patience.longestPauseMs);

    const next = await line(lines.length);

    greet(next, "restored", after);

    return next;
  };

  first.cut();

  const server = await comeBack();

  await opening.reached;

  return {
    ...{ canvas, device, server, comeBack },
    open: opening.open,
    fail: async () => {
      opening.fail();
      await sees(() => server.state, "closed");
    },
  };
}

test("setup clicked while a restored canvas opens is not sent to it", async () => {
  const { canvas, server, open } = await openRestoring(Plan, [], [stored(task("one"))]);
  const setup = canvas.initialize(Task.create({ title: "First" }));

  open();
  await sees(() => questionsOn(server).length + sentOn(server).length, 1);
  expect(sentOn(server), "sent to a canvas that the page has not shown").toEqual([]);
  expect(questionsOn(server)).toMatchObject([{ madeIn: "old", madeAt: 0 }]);

  tellFound(server, notInLog);
  expect(await setup).toMatchObject({ status: "refused", message: setBack });
  expect(canvas.unsaved()).toMatchObject([{ canSendAgain: false, isOnDevice: true }]);
  expect(sentOn(server)).toEqual([]);

  void canvas.initialize(Task.create({ title: "Fresh" }));
  await sees(() => sentOn(server).map(({ madeIn }) => madeIn), ["restored"]);
});

test.each(["before", "after"])(
  "setup clicked %s a restored canvas fails to open leaves the way free for a new one",
  async (when) => {
    const page = await openRestoring(Plan, [], [stored(task("one"))]);
    const { canvas, device } = page;
    const start = () => canvas.initialize(Task.create({ title: "First" }));
    const early = when === "before" ? start() : undefined;

    await page.fail();

    const setup = early ?? start();

    await sees(
      () => (device.kept?.edits.length ?? 0) + (device.kept?.unseen.length ?? 0),
      1,
      "what the device has",
    );
    expect(device.kept?.edits.map(({ edit }) => edit.madeIn)).toEqual(["old"]);
    await sees(() => canvas.list(Task).map(({ title }) => title), ["First"]);

    const next = await page.comeBack();

    await sees(() => questionsOn(next).length, 1);
    expect(questionsOn(next)).toMatchObject([{ madeIn: "old", madeAt: 0 }]);
    tellFound(next, notInLog);
    expect(await setup).toMatchObject({ status: "refused", message: setBack });
    expect(sentOn(next)).toEqual([]);

    void canvas.initialize(Task.create({ title: "Fresh" }));
    await sees(() => sentOn(next).map(({ madeIn }) => madeIn), ["restored"]);
  },
);

const ink = '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}';
const drawn = ink.replace('"x":0', '"x":9');

const oldStroke = bytesOf(
  entry("B1/x", "bob", [created("z", { height: 64, ink, width: 64 }, "stroke", { order: "a0" })]),
);

test("a stroke drawn while a restored drawing opens is on the device, and waits for the person", async () => {
  const page = await openRestoring(Drawing, [oldStroke], [oldStroke]);
  const { canvas, device, server } = page;
  const drawing = canvas.edit(Stroke.create({ ink: drawn }));

  page.open();
  await sees(() => questionsOn(server).length + canvas.unsaved().length, 1);
  expect(device.kept?.unseen.map(({ edit }) => edit.madeIn)).toEqual(["old"]);

  tellFound(server, notInLog);
  expect(await drawing).toMatchObject({ status: "refused", message: setBack });

  const [held = expect.fail("the stroke is on no list")] = canvas.unsaved();

  expect(held).toMatchObject({ canSendAgain: true, isOnDevice: true });
  expect(sentOn(server), "nobody asked for it").toEqual([]);
  void canvas.sendAgain(held.id);
  await sees(() => sentOn(server).length, 1);
});

test("a stroke drawn after a restored drawing failed to open is still there after a reload", async () => {
  const page = await openRestoring(Drawing, [oldStroke], [oldStroke]);
  const { canvas, device } = page;

  await page.fail();
  void canvas.edit(Stroke.create({ ink: drawn }));
  await sees(() => (device.kept?.edits.length ?? 0) + canvas.unsaved().length, 1);
  expect(canvas.unsaved(), "what a reload can lose").toEqual([]);
  await sees(() => canvas.list(Stroke).some((stroke) => stroke.ink === drawn), true);
  await canvas[Symbol.asyncDispose]();

  const kept = structuredClone(device.kept ?? expect.fail("the device has nothing"));
  const { tab, line } = newWires(newDevice(kept));
  const reloaded = await openOn(Drawing, "canvas", tab);

  onTestFinished(() => reloaded[Symbol.asyncDispose]());

  const server = await line(0);

  greet(server, "restored", [oldStroke]);
  await sees(() => questionsOn(server).length, 1);
  tellFound(server, notInLog);
  await sees(() => reloaded.unsaved().map(({ canSendAgain }) => canSendAgain), [true]);
  expect(reloaded.unsaved()).toMatchObject([{ isOnDevice: true }]);
  expect(sentOn(server), "nobody asked for it").toEqual([]);

  const [{ id } = expect.fail("the stroke is on no list")] = reloaded.unsaved();

  void reloaded.sendAgain(id);
  await sees(() => sentOn(server).length, 1);
  expect(
    sentOn(server).map(({ digest }) => digest),
    "the same edit",
  ).toEqual(kept.edits.map(({ edit }) => edit.digest));
});
