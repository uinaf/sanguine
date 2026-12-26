import type { EditResult } from "@sanguine.build/client/canvas";
import {
  type Change,
  defineCanvas,
  defineNode,
  field,
  type NodeOf,
} from "@sanguine.build/core/define";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { join } from "node:path";
import { describe, expect, onTestFinished, test } from "vite-plus/test";

import { openOn, type Unsaved } from "../../client/src/inside.ts";
import {
  newFolder,
  open as openServer,
  openTab,
  readLog,
  sees,
} from "../../server/test/harness.ts";
import { newTab } from "../../testing/src/tab.ts";
import {
  CanvasClient,
  defineCanvas as defineEffectCanvas,
  defineNode as defineEffectNode,
} from "../src/effect.ts";
import { openIn } from "./live.ts";

const size = { width: 180, height: 80 };

const PromiseTask = defineNode("task", {
  ...{ size, fields: { title: field.string(), week: field.whole({ min: 1, max: 53 }) } },
});

const PromiseNote = defineNode("note", {
  ...{ size, fields: { text: field.string(), week: field.whole({ min: 1, max: 4 }) } },
});

const PromisePlan = defineCanvas("plan", { nodes: [PromiseTask, PromiseNote] });
const PromiseOlder = defineCanvas("plan", { nodes: [PromiseTask] });

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

const EffectTask = defineEffectNode("task", {
  ...{ size, fields: { title: Schema.String, week: between(1, 53) } },
});

const EffectNote = defineEffectNode("note", {
  ...{ size, fields: { text: Schema.String, week: between(1, 4) } },
});

const EffectPlan = defineEffectCanvas("plan", { nodes: [EffectTask, EffectNote] });
const EffectOlder = defineEffectCanvas("plan", { nodes: [EffectTask] });

type TaskNode = NodeOf<typeof PromiseTask>;

type NoteNode = NodeOf<typeof PromiseNote>;

type Some<Type extends string> = Change<Type> | readonly [Change<Type>, ...Array<Change<Type>>];

type Older = {
  readonly tasks: () => Promise<ReadonlyArray<TaskNode>>;
  readonly leftOut: () => Promise<number>;
  readonly edit: (changes: Some<"task">) => Promise<EditResult<unknown>>;
};

type Page = Omit<Older, "edit"> & {
  readonly notes: () => Promise<ReadonlyArray<NoteNode>>;
  readonly edit: (changes: Some<"task" | "note">) => Promise<EditResult<unknown>>;
  readonly unsaved: () => Promise<ReadonlyArray<Unsaved>>;
  readonly sendAgain: (id: string) => Promise<EditResult<unknown>>;
};

type Sdk = {
  readonly name: string;
  readonly open: (port: number) => Promise<Page>;
  readonly openOlder: (port: number) => Promise<Older>;
};

const tabOf = (port: number) => newTab(() => `http://localhost:${port}`, "plan");

const { runPromise } = Effect;

const wires = (port: number) =>
  Layer.succeed(CanvasClient, {
    open: (plan, id, report) => openOn(plan, id, { ...tabOf(port), report }),
  });

const sdks: ReadonlyArray<Sdk> = [
  {
    name: "the Promise SDK",
    open: async (port) => {
      const canvas = await openOn(PromisePlan, "plan", tabOf(port));

      onTestFinished(() => canvas[Symbol.asyncDispose]());
      await canvas.loaded;

      return {
        tasks: async () => canvas.list(PromiseTask),
        notes: async () => canvas.list(PromiseNote),
        leftOut: async () => canvas.leftOut(),
        edit: (changes) => canvas.edit(changes),
        unsaved: async () => canvas.unsaved(),
        sendAgain: canvas.sendAgain,
      };
    },
    openOlder: async (port) => {
      const canvas = await openOn(PromiseOlder, "plan", tabOf(port));

      onTestFinished(() => canvas[Symbol.asyncDispose]());
      await canvas.loaded;

      return {
        tasks: async () => canvas.list(PromiseTask),
        leftOut: async () => canvas.leftOut(),
        edit: (changes) => canvas.edit(changes),
      };
    },
  },
  {
    name: "the Effect SDK",
    open: async (port) => {
      const { canvas } = await openIn(EffectPlan, wires(port));

      await runPromise(canvas.loaded);

      return {
        tasks: () => runPromise(canvas.list(EffectTask)),
        notes: () => runPromise(canvas.list(EffectNote)),
        leftOut: () => runPromise(canvas.leftOut()),
        edit: (changes) => runPromise(canvas.edit(changes)),
        unsaved: () =>
          runPromise(
            Stream.runHead(canvas.watch((now) => now.unsaved())).pipe(
              Effect.map(Option.getOrThrow),
            ),
          ),
        sendAgain: (id) => runPromise(canvas.sendAgain(id)),
      };
    },
    openOlder: async (port) => {
      const { canvas } = await openIn(EffectOlder, wires(port));

      await runPromise(canvas.loaded);

      return {
        tasks: () => runPromise(canvas.list(EffectTask)),
        leftOut: () => runPromise(canvas.leftOut()),
        edit: (changes) => runPromise(canvas.edit(changes)),
      };
    },
  },
];

const newTask = (title: string): Change<"task"> =>
  PromiseTask.create({ title, week: 1 }, { x: 0, y: 0 });

const newNote = (text: string): Change<"note"> =>
  PromiseNote.create({ text, week: 2 }, { x: 7, y: 7 });

const asTask = {
  update: (node: string): Change<"task"> => ({
    ...{ kind: "update", type: "task", node, fields: { week: 40 } },
  }),
  move: (node: string): Change<"task"> => ({
    ...{ kind: "move", type: "task", node, seen: { x: 7, y: 7 }, to: { x: 50, width: 999 } },
  }),
  remove: (node: string): Change<"task"> => ({ kind: "remove", type: "task", node }),
};

async function savedOn(port: number) {
  const { picture, close } = await openTab(port);

  await sees(() => picture().connection, "live");

  const objects = [...picture().objects.values()].map(({ id, type, point, fields }) => ({
    ...{ id, type, x: point.x, y: point.y },
    ...Object.fromEntries(
      fields.map(({ name, value: { kind } }) => [name, "value" in kind ? kind.value : kind.case]),
    ),
  }));

  await close();

  return objects;
}

const one = <Value>(all: ReadonlyArray<Value>): Value =>
  all.length === 1 && all[0] !== undefined ? all[0] : expect.fail(`there are ${all.length}`);

describe.each(sdks)("$name", ({ open, openOlder }) => {
  async function start() {
    const file = join(newFolder(), "canvas.db");
    const running = await openServer({ file, canvases: [PromisePlan] });
    const page = await open(running.port);

    await page.edit(newTask("one"));
    await page.edit(newNote("two"));

    const stop = () => running.server[Symbol.asyncDispose]();

    return {
      ...{ file, page, port: running.port, stop },
      task: one(await page.tasks()),
      note: one(await page.notes()),
      reopen: async () => {
        await stop();

        return openServer({ file, port: running.port, canvases: [PromisePlan] });
      },
    };
  }

  test("a change under the name of another type saves nothing, also not beside a right one", async () => {
    const { page, port, task, note, file, reopen } = await start();
    const before = await savedOn(port);

    const wrong = [
      asTask.update(note.id),
      asTask.move(note.id),
      asTask.remove(note.id),
      [PromiseTask.update(task, { week: 8 }), asTask.update(note.id)],
      [PromiseTask.remove(task), newTask("three"), asTask.remove(note.id)],
    ] as const;

    for (const changes of wrong) {
      expect(await page.edit(changes)).toMatchObject({
        ...{ status: "refused", code: "invalid" },
        message: "This change is for a task node, but the node is a note node.",
      });
    }

    const refused = await page.unsaved();

    expect(refused).toHaveLength(wrong.length);

    for (const { id, canSendAgain } of refused) {
      expect(canSendAgain).toBe(false);
      expect(await page.sendAgain(id)).toMatchObject({ status: "refused", code: "invalid" });
    }

    expect(await page.tasks()).toEqual([task]);
    expect(await page.notes()).toEqual([note]);
    expect(await savedOn(port)).toEqual(before);

    const { server } = await reopen();

    expect(await savedOn(port)).toEqual(before);
    expect(await (await open(port)).notes()).toEqual([note]);
    await server[Symbol.asyncDispose]();
    expect(readLog(file)).toHaveLength(2);
  });

  test("right changes of both types are saved, together and written by hand", async () => {
    const { page, port, task, note, reopen } = await start();

    const answer = await page.edit([
      asTask.update(task.id),
      asTask.move(task.id),
      PromiseNote.update(note, { week: 3 }),
    ]);

    expect(answer).toMatchObject({ status: "saved" });
    expect(await page.edit(newNote("three"))).toMatchObject({ status: "saved" });
    expect(await page.edit(PromiseNote.remove(note))).toMatchObject({ status: "saved" });
    await reopen();

    const later = await open(port);

    expect(await later.tasks()).toEqual([{ ...task, week: 40, x: 50, y: 7, width: 999 }]);
    expect(await later.notes()).toMatchObject([{ text: "three", week: 2 }]);
  });

  test("an older app cannot change a node that it does not show, and keeps fields that it does not know", async () => {
    const { page, port, task, note, reopen } = await start();
    const raw = await openTab(port);

    await sees(() => raw.picture().connection, "live");
    await raw.add({
      kind: "changes",
      changes: [
        {
          seenUpTo: 0,
          kind: {
            case: "setField",
            value: {
              objectId: task.id,
              field: { name: "colour", value: { kind: { case: "text", value: "red" } } },
            },
          },
        },
      ],
    });
    await sees(() => raw.picture().list.every(({ state }) => state === "saved"), true);

    const older = await openOlder(port);

    expect(await older.leftOut()).toBe(1);
    expect(await older.edit(asTask.update(note.id))).toMatchObject({ code: "invalid" });
    expect(await older.edit(PromiseTask.update(task, { week: 9 }))).toMatchObject({
      status: "saved",
    });
    await reopen();
    expect(await savedOn(port)).toMatchObject(
      expect.arrayContaining([
        expect.objectContaining({ id: task.id, week: 9, colour: "red" }),
        expect.objectContaining({ id: note.id, week: 2, text: "two" }),
      ]),
    );
    expect(await page.leftOut()).toBe(0);
  });

  test("without a connection a wrong change is refused at once, and a right one is saved later", async () => {
    const { page, port, task, note, reopen, stop } = await start();

    await stop();

    const made = page.edit(newNote("offline"));
    const right = page.edit(PromiseTask.update(task, { week: 5 }));

    await expect.poll(page.notes).toHaveLength(2);

    const wrong = Promise.all((await page.notes()).map(({ id }) => page.edit(asTask.remove(id))));

    await expect.poll(page.unsaved).toMatchObject([{ code: "invalid" }, { code: "invalid" }]);
    expect(await page.notes()).toHaveLength(2);
    expect(await wrong).toMatchObject([{ status: "refused" }, { status: "refused" }]);

    await reopen();
    expect([await made, await right]).toMatchObject([{ status: "saved" }, { status: "saved" }]);
    expect(await savedOn(port)).toHaveLength(3);
    expect(await (await open(port)).tasks()).toMatchObject([{ week: 5 }]);
    expect(new Set((await page.notes()).map(({ text }) => text))).toEqual(
      new Set([note.text, "offline"]),
    );
  });
});
