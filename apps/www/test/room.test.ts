import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build, preview, type InlineConfig } from "vite";
import { expect, test } from "vite-plus/test";

import type { entries, heart, wings, openDrawing } from "./room-plan.ts";
import { launchBrowser } from "../../../tools/launch.ts";

declare const demoModule: {
  entries: typeof entries;
  heart: typeof heart;
  wings: typeof wings;
  openDrawing: typeof openDrawing;
};

declare function offline(): Promise<void>;

async function visit(cleanup: AsyncDisposableStack) {
  const outDir = await mkdtemp(join(tmpdir(), "room-"));
  cleanup.defer(() => rm(outDir, { recursive: true, force: true }));

  const config: InlineConfig = {
    root: join(import.meta.dirname, ".."),
    configFile: false,
    logLevel: "error",
    plugins: [
      {
        name: "inspect-drawing-log",
        enforce: "pre",
        resolveId(source: string, importer?: string) {
          if (source === "./index.ts" && importer?.endsWith("/room/ink.ts")) {
            return join(import.meta.dirname, "room-plan.ts");
          }
        },
      },
    ],
    build: {
      outDir,
      rolldownOptions: {
        input: join(import.meta.dirname, "room-plan.ts"),
        preserveEntrySignatures: "strict",
        output: { entryFileNames: "room.js" },
      },
    },
  };

  await build(config);
  const server = await preview({ ...config, preview: { port: 0, host: "127.0.0.1" } });
  cleanup.defer(() => server.close());
  const browser = cleanup.use(await launchBrowser());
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

test("the planner leaves a future slot to the visitor and the view tracks saves without replay", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, errors } = await visit(cleanup);

  const result = await page.evaluate(async () => {
    const drawing = await demoModule.openDrawing();
    const slots = drawing.marks();
    const first = slots[0];
    const future = slots.at(-1);

    if (!first || !future) {
      throw new Error("Missing slots");
    }

    const changes = Promise.withResolvers<void>();
    const states = new Set<string>();
    const claimed: Array<string> = [];
    let last = drawing.marks();
    let status = drawing.saveState();
    let duplicates = 0;
    let started = false;
    let copies = 0;
    const instantiate = WebAssembly.instantiate;
    WebAssembly.instantiate = new Proxy(instantiate, {
      apply(target, _receiver, args: [WebAssembly.Module, WebAssembly.Imports?]) {
        copies += 1;

        return target(...args);
      },
    });

    const off = drawing.subscribe(() => {
      const marks = drawing.marks();
      const next = drawing.saveState();

      if (next === status && last === marks) {
        duplicates += 1;
      }

      status = next;
      last = marks;
      states.add(next.state);

      if (marks.at(-1)?.writer === "Planner") {
        claimed.push("overwritten");
      }

      if (!started && marks[0]?.writer === "Planner") {
        started = true;
        changes.resolve(
          Promise.all([drawing.change(first.id, "0"), drawing.change(future.id, "reserved")]).then(
            () => {},
          ),
        );
      }
    });

    await drawing.play(
      slots.map((_, i) => String(i)),
      0,
    );
    await changes.promise;
    off();
    WebAssembly.instantiate = instantiate;
    const live = drawing.marks();
    await drawing.undo();
    const { marks } = await drawing.receipt();
    await drawing.close();

    return {
      copies,
      duplicates,
      pending: states.has("saving"),
      claimed,
      drawn: live.filter(({ writer }) => writer === "Planner").length,
      kept: marks.filter(({ writer }) => writer === "You").map(({ ink }) => ink),
    };
  });

  expect(errors).toEqual([]);
  expect(result).toEqual({
    copies: 1,
    duplicates: 0,
    pending: true,
    claimed: [],
    drawn: 38,
    kept: ["0", "reserved"],
  });
}, 45_000);

test("overlapping restarts replace the worker once and receipt failure does not undo a save", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, started, errors } = await visit(cleanup);

  const result = await page.evaluate(async () => {
    const drawing = await demoModule.openDrawing();
    await Promise.all([drawing.restart(), drawing.restart()]);
    const instantiate = WebAssembly.instantiate;
    WebAssembly.instantiate = new Proxy(instantiate, {
      apply() {
        throw new Error("receipt reader unavailable");
      },
    });
    await drawing.add("saved");
    const problem = await drawing.receipt().then(() => "", String);
    WebAssembly.instantiate = instantiate;
    const last = (await drawing.receipt()).marks.at(-1);
    await drawing.close();

    return { problem, ink: last?.ink };
  });

  expect(errors).toEqual([]);
  expect(started()).toBe(2);
  expect(result.ink).toBe("saved");
  expect(result.problem).toContain("Could not read the receipt. Saved edits are unchanged.");
}, 45_000);

test("a worker error stops restart and later writes explicitly", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page } = await visit(cleanup);

  const failures = await page.evaluate(async () => {
    const drawing = await demoModule.openDrawing();
    const original = Worker;

    const broken = URL.createObjectURL(
      new Blob(['throw new Error("failed worker")'], { type: "text/javascript" }),
    );

    window.Worker = class extends original {
      constructor(_url: string | URL, options?: WorkerOptions) {
        super(broken, options);
      }
    };
    const restart = await drawing.restart().then(() => "", String);
    window.Worker = original;
    URL.revokeObjectURL(broken);
    const write = await drawing.add("late").then(() => "", String);
    await drawing.close();

    return [restart, write];
  });

  expect(failures).toEqual([
    expect.stringContaining("failed worker"),
    expect.stringContaining("stopped"),
  ]);
}, 45_000);

test("the visitor sees planner ink only after delivery even when the journal has it", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, errors } = await visit(cleanup);

  const result = await page.evaluate(async () => {
    const Channel = MessageChannel;
    let visitor: MessagePort | undefined;
    window.MessageChannel = class extends Channel {
      constructor() {
        super();
        visitor = this.port1;
      }
    };
    const drawing = await demoModule.openDrawing();
    window.MessageChannel = Channel;

    if (!visitor?.onmessage) {
      throw new Error("Missing visitor channel");
    }

    const receive = visitor.onmessage;
    const held: Array<MessageEvent> = [];
    visitor.onmessage = (event) => {
      held.push(event);
    };

    const playing = drawing.play(
      demoModule.wings.map((wing) => JSON.stringify(wing)),
      0,
    );

    const deadline = performance.now() + 10_000;

    while (!(await drawing.receipt()).marks.some(({ writer }) => writer === "Planner")) {
      if (performance.now() > deadline) {
        throw new Error("No planner edit reached storage");
      }

      await new Promise(requestAnimationFrame);
    }

    const visible = drawing.marks().some(({ ink }) => ink !== "");
    visitor.onmessage = receive;

    for (const event of held) {
      receive.call(visitor, event);
    }

    await playing;
    const delivered = drawing.marks().filter(({ writer }) => writer === "Planner").length;
    await drawing.close();

    return { blocked: held.length > 0, visible, delivered };
  });

  expect(errors).toEqual([]);
  expect(result).toEqual({ blocked: true, visible: false, delivered: 40 });
}, 45_000);

test("a room dies after storage, reconnects and saves again in the same page", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, errors, workers, started } = await visit(cleanup);

  const result = await page.evaluate(async () => {
    const { openDrawing, heart, wings } = demoModule;
    const seed = heart.map((mark) => JSON.stringify(mark));
    const demo = await openDrawing(seed);
    await offline();
    const supplied = wings.map((mark) => JSON.stringify(mark));
    await demo.play(supplied, 0);
    const original = demo.marks();

    const planned = original.filter(
      ({ ink, writer }, i) => ink === supplied[i] && writer === "Planner",
    ).length;

    const [first, second, third, fourth, fifth] = original;

    if (!first || !second || !third || !fourth || !fifth) {
      throw new Error("Missing wings");
    }

    const free = ["M1 3 Q4 5 6 7", "M7 9 L11 10"].map((d) =>
      JSON.stringify({ d, color: "red", x: 0, y: 0, width: 3 }),
    );

    const right = () => {
      const now = demo.marks()[0];

      if (!now) {
        throw new Error("Missing first stroke");
      }

      const point: { x: number } = JSON.parse(now.ink);

      return demo.change(first.id, JSON.stringify({ ...point, x: point.x + 1 }));
    };

    demo.pause();
    const edit = right();
    const twice = right();
    const added = demo.add(free[0] ?? "");
    await new Promise<void>((resolve) => {
      const off = demo.subscribe(() => {
        if (demo.saveState().state === "on_this_device" && demo.saveState().waiting === 3) {
          off();
          resolve();
        }
      });
    });
    const preview = demo.marks();
    const paused = await demo.receipt();
    await demo.resume();
    await Promise.all([edit, twice, added]);
    const before = await demoModule.entries();
    const post = MessagePort.prototype.postMessage;

    function interruptNextSave(interrupt: (head: number) => Promise<void>) {
      const done = Promise.withResolvers<void>();

      const timer = setTimeout(() => {
        MessagePort.prototype.postMessage = post;
        done.reject(new Error("No stored journal answer was intercepted"));
      }, 5000);

      MessagePort.prototype.postMessage = function (data, options) {
        if (data?.value?.tag === "stored") {
          clearTimeout(timer);
          MessagePort.prototype.postMessage = post;
          done.resolve(interrupt(data.value.head));
        } else {
          post.call(this, data, Array.isArray(options) ? { transfer: options } : options);
        }
      };

      return done.promise;
    }

    let waiting = 0;

    const restart = interruptNextSave(async (head) => {
      if (head !== before.length + 1) {
        throw new Error(`Intercepted storage at the wrong head: ${head}`);
      }

      waiting = demo.saveState().waiting;

      return demo.restart();
    });

    const changes = new Map([
      [first.id, JSON.stringify({ ...wings[0], x: 2 })],
      [second.id, JSON.stringify({ ...wings[1], y: 16 })],
      [third.id, JSON.stringify({ ...wings[2], width: 7 })],
      [fourth.id, ""],
      [fifth.id, JSON.stringify({ ...wings[4], color: "red" })],
    ]);

    const change = (id: string) => demo.change(id, changes.get(id) ?? "");
    const pending = change(second.id);
    await restart.catch(async (error: unknown) => {
      await demoModule.entries();
      throw error;
    });
    const after = await demoModule.entries();
    await pending;
    await change(third.id);
    await change(fourth.id);
    await change(fifth.id);
    await demo.add(free[1] ?? "");
    await demo.restart();
    await demo.undo();
    const receipt = await demo.receipt();
    const matches = JSON.stringify(receipt.marks) === JSON.stringify(demo.marks());

    const unanswered = interruptNextSave(async () => {});
    void right();
    await unanswered;

    return {
      planned,
      waiting,
      pendingOnReload: demo.saveState().waiting,
      beforeResume: paused.marks.filter(
        ({ ink, writer }, i) => ink === supplied[i] && writer === "Planner",
      ).length,
      preview:
        preview[0]?.ink === changes.get(first.id) &&
        preview[0]?.writer === "You" &&
        preview.at(-1)?.ink === free[0] &&
        preview.at(-1)?.writer === "You" &&
        paused.marks.length === original.length,
      matches,
      seeded: seed.every(
        (ink, i) => receipt.marks[40 + i]?.ink === ink && receipt.marks[40 + i]?.writer === "Setup",
      ),
      freehand: free.every(
        (ink, i) =>
          receipt.marks[original.length + i]?.ink === ink &&
          receipt.marks[original.length + i]?.writer === "You",
      ),
      undos: receipt.undos,
      kept: receipt.marks.filter(
        ({ id, ink, writer }) => writer === "You" && changes.get(id) === ink,
      ).length,
      restored: receipt.marks.filter(
        ({ id, ink, writer }) => writer === "Setup" && ink === "" && !changes.has(id),
      ).length,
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
    matches: true,
    preview: true,
    seeded: true,
    freehand: true,
    additional: 1,
    intact: true,
  });
  await page.context().setOffline(false);
  await page.reload();
  expect(
    await page.evaluate(async () => {
      const demo = await demoModule.openDrawing();

      const fresh = demo
        .marks()
        .filter(({ ink, writer }) => ink === "" && writer === "Setup").length;

      await demo.close();

      return fresh;
    }),
  ).toBe(40);
}, 45_000);

test("a group of strokes is one entry in the room, and a missing stroke stops all of it", async () => {
  await using cleanup = new AsyncDisposableStack();
  const { page, errors } = await visit(cleanup);

  const result = await page.evaluate(async () => {
    const drawing = await demoModule.openDrawing(["one", "two"]);
    const seeds = drawing.marks().slice(40);
    const before = (await demoModule.entries()).length;
    const inks = () => drawing.marks().map(({ ink }) => ink);
    const moved = seeds.map(({ id }) => ({ id, ink: "moved" }));
    const saving = drawing.changeAll(moved);
    const preview = inks().slice(40);
    await saving;
    const after = (await demoModule.entries()).length;

    const problem = await drawing
      .changeAll([...seeds.map(({ id }) => ({ id, ink: "again" })), { id: "gone", ink: "again" }])
      .then(() => "", String);

    const kept = inks().slice(40);
    await drawing.close();

    return { preview, kept, problem, added: after - before };
  });

  expect(result).toEqual({
    preview: ["moved", "moved"],
    kept: ["moved", "moved"],
    problem: "Error: This mark is no longer on the canvas",
    added: 1,
  });
  expect(errors).toEqual([]);
});
