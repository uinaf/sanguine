import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { chromium } from "playwright";
import { build, preview } from "vite";
import { expect, test } from "vite-plus/test";

import type { openDemo as open, Task as taskType } from "./room-plan.ts";
import type { openDrawing } from "../src/room/ink.ts";

declare const demoModule: {
  openDemo: typeof open;
  Task: typeof taskType;
  openDrawing: typeof openDrawing;
};

declare function offline(): Promise<void>;

async function visit(cleanup: AsyncDisposableStack) {
  const outDir = await mkdtemp(join(tmpdir(), "room-"));
  cleanup.defer(() => rm(outDir, { recursive: true, force: true }));

  const config = {
    root: join(import.meta.dirname, ".."),
    configFile: false,
    logLevel: "error",
    build: {
      outDir,
      rolldownOptions: {
        input: join(import.meta.dirname, "room-plan.ts"),
        preserveEntrySignatures: "strict",
        output: { entryFileNames: "room.js" },
      },
    },
  } as const;

  await build(config);
  const server = await preview({ ...config, preview: { port: 0, host: "127.0.0.1" } });
  cleanup.defer(() => server.close());
  const browser = cleanup.use(await chromium.launch());
  const page = await browser.newPage();
  const errors: Array<string> = [];
  const workers = new Set<number>();
  let started = 0;
  page.on("worker", (worker) => {
    const id = started++;
    workers.add(id);
    worker.on("close", () => workers.delete(id));
  });
  page.on("pageerror", (error) => errors.push(error.message));
  const [url] = server.resolvedUrls?.local ?? [];

  if (url === undefined) {
    throw new Error("No address for the demo");
  }

  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<script type="module">import * as room from "/room.js"; window.demoModule = room;</script>',
    }),
  );
  await page.goto(url);
  await page.exposeFunction("offline", () => page.context().setOffline(true));

  return { page, errors, workers, started: () => started };
}

test("undo clears only the planner's ink and keeps the visitor's replacement and new stroke", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, errors } = await visit(cleanup);

  const receipt = await page.evaluate(async () => {
    const drawing = await demoModule.openDrawing(["seed one", "seed two"]);
    const slots = drawing.marks().slice(0, 40);
    const seed = drawing.marks()[40];
    const first = slots[0];

    if (
      slots.length !== 40 ||
      !first ||
      seed?.ink !== "seed one" ||
      !slots.every(({ ink, writer }) => ink === "" && writer === "Setup")
    ) {
      throw new Error("Missing blank marks");
    }

    const inks = slots.map((_, i) => `opaque:${i} 🖋`);
    const seen = new Set<string>();

    const off = drawing.subscribe(() => {
      for (const mark of drawing.marks()) {
        if (mark.writer === "Planner") {
          seen.add(mark.ink);
        }
      }
    });

    await drawing.play(inks, 0);
    off();
    const ordered = [...seen];

    if (!inks.every((ink, i) => drawing.marks()[i]?.ink === ink && ordered[i] === ink)) {
      throw new Error("The planner did not save the supplied strokes in order");
    }

    drawing.pause();
    const replacement = drawing.change(first.id, "replacement");
    const changedSeed = drawing.change(seed.id, "changed seed");
    const extra = drawing.add("extra");
    await drawing.resume();
    await Promise.all([replacement, changedSeed, extra]);
    await offline();
    await drawing.restart();
    await drawing.undo();
    const saved = await drawing.receipt();
    const ids = slots.every(({ id }, i) => saved.marks[i]?.id === id);
    const matches = JSON.stringify(saved.marks) === JSON.stringify(drawing.marks());
    await drawing.close();

    return {
      ids,
      matches,
      undos: saved.undos,
      marks: saved.marks.map(({ ink, writer }) => [ink, writer]),
    };
  });

  expect(errors).toEqual([]);
  expect(receipt).toEqual({
    ids: true,
    matches: true,
    undos: 1,
    marks: [
      ["replacement", "You"],
      ...Array.from({ length: 39 }, () => ["", "Setup"]),
      ["changed seed", "You"],
      ["seed two", "Setup"],
      ["extra", "You"],
    ],
  });
}, 45_000);

test("a room dies after storage, reconnects and saves again in the same page", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, errors, workers, started } = await visit(cleanup);

  const result = await page.evaluate(async () => {
    const { openDemo, Task } = demoModule;
    const demo = await openDemo();
    const { canvas } = demo;
    await offline();
    await demo.plan();
    const planned = canvas.list(Task).filter(({ week }) => week === 11).length;
    const [first, second, third, fourth, fifth] = canvas.list(Task);

    if (!first || !second || !third || !fourth || !fifth) {
      throw new Error("Missing tasks");
    }

    demo.pause();
    const edit = canvas.edit(Task.update(first, { week: 15 }));
    await new Promise<void>((resolve) => {
      const off = canvas.subscribe(() => {
        if (canvas.saveState().state === "on_this_device") {
          off();
          resolve();
        }
      });
    });
    const paused = await demo.receipt();
    await demo.resume();
    const confirmed = await edit;
    const before = await demo.entries();
    const post = MessagePort.prototype.postMessage;

    function interruptNextSave(interrupt: () => Promise<void>) {
      const done = Promise.withResolvers<void>();
      MessagePort.prototype.postMessage = function (data, options) {
        if (data?.value?.tag === "stored") {
          MessagePort.prototype.postMessage = post;
          done.resolve(interrupt());
        } else {
          post.call(this, data, Array.isArray(options) ? { transfer: options } : options);
        }
      };

      return done.promise;
    }

    let waiting = 0;

    const restart = interruptNextSave(() => {
      waiting = canvas.saveState().waiting;

      return demo.restart();
    });

    const pending = canvas.edit(Task.update(second, { week: 16 }));
    await restart.catch(async (error: unknown) => {
      await demo.entries();
      throw error;
    });
    const after = await demo.entries();
    const recovered = await pending;
    const next = await canvas.edit(Task.update(third, { week: 17 }));
    const another = await canvas.edit(Task.update(fourth, { week: 10 }));
    const last = await canvas.edit(Task.update(fifth, { week: 19 }));
    await demo.restart();
    const [run] = canvas.runs();

    if (!run) {
      throw new Error("Missing planner run");
    }

    const undo = await canvas.undo(run.number);
    const receipt = await demo.receipt();

    const changes = new Map([
      [first.title, 15],
      [second.title, 16],
      [third.title, 17],
      [fourth.title, 10],
      [fifth.title, 19],
    ]);

    const unanswered = interruptNextSave(async () => {});
    void canvas.edit(Task.update(first, { week: 20 }));
    await unanswered;

    return {
      planned,
      waiting,
      pendingOnReload: canvas.saveState().waiting,
      beforeResume: paused.tasks.filter(({ week, writer }) => week === 11 && writer === "Planner")
        .length,
      undos: receipt.undos,
      kept: receipt.tasks.filter(
        ({ name, week, writer }) => writer === "You" && changes.get(name) === week,
      ).length,
      restored: receipt.tasks.filter(
        ({ name, week, writer }) => writer === "Setup" && week === 10 && !changes.has(name),
      ).length,
      answers: [
        confirmed.status,
        recovered.status,
        next.status,
        another.status,
        last.status,
        undo.status,
      ],
      additional: after.length - before.length,
      intact: before.every(
        (entry, i) =>
          entry.length === after[i]?.length && entry.every((byte, j) => byte === after[i]?.[j]),
      ),
    };
  });

  expect(errors).toEqual([]);
  expect(started()).toBe(3);
  expect([...workers]).toEqual([2]);
  expect(result).toEqual({
    planned: 40,
    waiting: 1,
    kept: 5,
    restored: 35,
    undos: 1,
    beforeResume: 40,
    pendingOnReload: 1,
    answers: Array.from({ length: 6 }, () => "saved"),
    additional: 1,
    intact: true,
  });
  await page.context().setOffline(false);
  await page.reload();
  expect(
    await page.evaluate(async () => {
      const { openDemo, Task } = demoModule;
      const demo = await openDemo();
      const fresh = demo.canvas.list(Task).filter(({ week }) => week === 10).length;
      await demo.close();

      return fresh;
    }),
  ).toBe(40);
}, 45_000);
