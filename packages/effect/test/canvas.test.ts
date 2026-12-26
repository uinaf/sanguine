import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Cause, Effect, Exit, Fiber, Logger, Scope, Stream } from "effect";
import { expect, test } from "vite-plus/test";

import { entries, keyFor, newDevice, refused, sees } from "../../client/test/harness.ts";
import { note, stored, task } from "../../client/test/plan.ts";
import { fieldSet } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { CanvasClient, defineNode, mustSave, type NodeId, openCanvas } from "../src/effect.ts";
import { arrives, greet, livePlan, newClient, openIn, Plan, saves, sent, Task } from "./live.ts";

const { runPromise, runPromiseExit, runFork, runSync } = Effect;

test("these tests run on the Effect that this run asks for", async () => {
  const wanted = process.env["EFFECT"] ?? "effect";
  const manifest = join(import.meta.dirname, "../node_modules", wanted, "package.json");

  expect(await readFile(manifest, "utf8")).toContain(
    wanted === "effect-oldest" ? '"version": "4.2.0"' : '"version": "4.',
  );
  expect(Effect).toBe((await import(wanted)).Effect);
});

test("a page opens a canvas, reads it and saves", async () => {
  const { layer, line, opened } = newClient();

  const page = runPromise(
    Effect.gen(function* () {
      const plan = yield* openCanvas(Plan);

      yield* plan.loaded;

      const [first] = yield* plan.list(Task);

      if (first === undefined) {
        return expect.fail("there is no task");
      }

      const { nodes } = yield* plan.edit(Task.update(first, { week: 4 })).pipe(mustSave);
      const now = yield* plan.get(Task, first.id);

      return { nodes, now, leftOut: yield* plan.leftOut() };
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  const server = await line(0);

  greet(server, [task("one"), note("hint")]);
  await arrives(server, 1);
  saves(server, 1);

  const { nodes, now, leftOut } = await page;

  expect(nodes).toEqual([now]);
  expect(now).toMatchObject({ id: "one", week: 4 });
  expect(leftOut).toBe(1);
  expect(opened).toEqual(["plan"]);
  expect(server.state).toBe("closed");
});

test("a refused edit is an answer, and with mustSave a failure", async () => {
  const { canvas, server } = await livePlan();
  const answered = runPromise(canvas.edit(Task.create({ title: "Ship" })));

  await arrives(server, 1);
  server.tell(refused(1, "canvasFull"));
  expect(await answered).toMatchObject({ status: "refused", code: "canvas_full" });

  const failed = runPromise(
    canvas.edit(Task.create({ title: "Ship" })).pipe(
      mustSave,
      Effect.catchTag("EditRefused", ({ code, message, next }) =>
        Effect.succeed({ code, message, next }),
      ),
    ),
  );

  await arrives(server, 2);
  server.tell(refused(2, "canvasFull"));
  expect(await failed).toEqual({
    code: "canvas_full",
    message: expect.stringMatching(/./u),
    next: expect.stringMatching(/./u),
  });
});

test("the unsaved work can be sent again and dropped", async () => {
  const { canvas, server } = await livePlan();
  let unsaved: ReadonlyArray<{ readonly id: string }> = [];

  runFork(
    canvas
      .watch((now) => now.unsaved())
      .pipe(
        Stream.runForEach((now) =>
          Effect.sync(() => {
            unsaved = now;
          }),
        ),
      ),
  );

  for (const number of [1, 2]) {
    runFork(canvas.edit(Task.create({ title: `${number}` })));
    await arrives(server, number);
    server.tell(refused(number, "canvasFull"));
  }

  await sees(() => unsaved.length, 2);

  const [first, second] = unsaved;
  const again = runPromise(canvas.sendAgain(first?.id ?? "none").pipe(mustSave));

  await sees(() => unsaved.length, 1);
  expect(await runPromise(canvas.sendAgain(first?.id ?? "none").pipe(Effect.flip))).toMatchObject({
    ...{ _tag: "UnsavedMissing", id: first?.id },
    message: `There is no unsaved edit ${first?.id}.`,
  });

  await arrives(server, 3);
  saves(server, 3);
  expect((await again).nodes).toMatchObject([{ type: "task", title: "1" }]);
  await runPromise(canvas.drop(second?.id ?? "none"));
  await sees(() => unsaved, []);
});

test("a canvas that closes first leaves the edit undecided, and later edits are a defect", async () => {
  const { canvas, server, close, device } = await livePlan();
  const answered = runPromiseExit(canvas.edit(Task.create({ title: "Ship" })).pipe(mustSave));

  await arrives(server, 1);
  await close();

  const ended = await answered;

  expect(Exit.isFailure(ended) && Cause.squash(ended.cause)).toMatchObject({
    _tag: "EditUndecided",
    id: keyFor("A/1"),
  });
  expect(device.kept?.edits).toHaveLength(1);

  const late = await runPromiseExit(canvas.edit(Task.create({ title: "late" })));

  expect(Exit.isFailure(late) && Cause.hasDies(late.cause)).toBe(true);
});

test("a time limit ends only the wait, and the edit is still saved once", async () => {
  const { canvas, server } = await livePlan();

  const waited = await runPromiseExit(
    canvas.edit(Task.create({ title: "slow" })).pipe(Effect.timeout("20 millis")),
  );

  expect(Exit.isFailure(waited) && Cause.squash(waited.cause)).toMatchObject({
    _tag: "TimeoutError",
  });
  await arrives(server, 1);
  saves(server, 1);
  await runPromise(
    canvas
      .watch((now) => now.saveState().state)
      .pipe(
        Stream.takeUntil((state) => state === "saved"),
        Stream.runDrain,
      ),
  );
  expect(sent(server)).toBe(1);
  expect(await runPromise(canvas.list(Task))).toMatchObject([{ title: "slow" }]);
});

test("the same edit run twice saves twice", async () => {
  const { canvas, server } = await livePlan();
  const add = canvas.edit(Task.create({ title: "again" }));
  const both = runPromise(Effect.all([add, add], { concurrency: "unbounded" }));

  await arrives(server, 2);
  saves(server, 1);
  saves(server, 2);
  expect(await both).toMatchObject([{ status: "saved" }, { status: "saved" }]);
  expect(await runPromise(canvas.list(Task))).toHaveLength(2);
});

test("a node that is not there is a failure with its id", async () => {
  const { canvas } = await livePlan(task("one"));
  const [one] = await runPromise(canvas.list(Task));
  const gone: NodeId<"task"> = one?.id ?? expect.fail("there is no task");
  const empty = await livePlan();

  expect(await runPromise(empty.canvas.get(Task, gone).pipe(Effect.flip))).toMatchObject({
    ...{ _tag: "NodeMissing", type: "task", id: "one" },
    message: "The canvas shows no task with the id one.",
  });
});

test("a stream starts with the present, skips what did not change, and gives a slow reader the newest", async () => {
  const { canvas, server } = await livePlan(task("one", { week: 7 }));
  const seen: Array<number | undefined> = [];
  const isRead = Promise.withResolvers<void>();

  const reader = runFork(
    canvas
      .watch((now) => now.list(Task)[0]?.week)
      .pipe(
        Stream.runForEach((week) =>
          Effect.promise(async () => {
            seen.push(week);
            await isRead.promise;
          }),
        ),
      ),
  );

  await sees(() => seen, [7]);
  server.tell(entries(1, stored(fieldSet("one", "week", 8, 7, "ann"))));
  server.tell(entries(2, stored(fieldSet("one", "week", 9, 8, "ann"))));
  server.tell(entries(3, stored(task("two"))));
  await sees(() => runSync(canvas.list(Task)).length, 2);
  expect(seen).toEqual([7]);
  isRead.resolve();
  await sees(() => seen, [7, 9]);
  server.tell(entries(4, stored(task("three"))));
  await sees(() => runSync(canvas.list(Task)).length, 3);
  await settle();
  expect(seen).toEqual([7, 9]);
  await runPromise(Fiber.interrupt(reader));
  server.tell(entries(5, stored(fieldSet("one", "week", 10, 9, "ann"))));
  await sees(() => runSync(canvas.list(Task, ({ week }) => week === 10)).length, 1);
  expect(seen).toEqual([7, 9]);
});

test("a stream ends when its canvas closes, and says the last value first", async () => {
  const { canvas, close } = await livePlan(task("one", { week: 7 }));
  const weeks = canvas.watch((now) => now.list(Task)[0]?.week);
  const watched = runPromise(Stream.runCollect(weeks));

  await runPromise(weeks.pipe(Stream.take(1), Stream.runDrain));
  await close();
  expect(await watched).toEqual([7]);
  expect(await runPromise(Stream.runCollect(weeks))).toEqual([7]);
});

test("a canvas that nobody waits for any more closes when it comes", async () => {
  const loads = Promise.withResolvers<void>();
  const before = (_: string, step: string) => (step === "load" ? loads.promise : Promise.resolve());
  const device = newDevice(undefined, { records: new Map(), locks: new Set(), before });
  const { layer, line } = newClient(device);

  const opening = await runPromiseExit(
    openCanvas(Plan).pipe(
      Effect.timeout("20 millis"),
      Effect.andThen(Effect.never),
      Effect.scoped,
      Effect.provide(layer),
    ),
  );

  expect(Exit.isFailure(opening) && Cause.squash(opening.cause)).toMatchObject({
    _tag: "TimeoutError",
  });
  loads.resolve();

  const server = await line(0);

  await sees(() => server.state, "closed");
});

test("a canvas closes when it comes after its scope was closed", async () => {
  const loads = Promise.withResolvers<void>();
  const before = (_: string, step: string) => (step === "load" ? loads.promise : Promise.resolve());
  const device = newDevice(undefined, { records: new Map(), locks: new Set(), before });
  const { layer, line, opened } = newClient(device);
  const scope = await runPromise(Scope.make());

  const opening = runPromiseExit(
    openCanvas(Plan).pipe(Scope.provide(scope), Effect.provide(layer)),
  );

  await sees(() => opened, ["plan"]);
  await runPromise(Scope.close(scope, Exit.void));
  loads.resolve();
  expect(await opening).toMatchObject({ _tag: "Failure" });
  expect((await line(0)).state).toBe("closed");
});

test("a new try waits for the first one, also after another one was refused", async () => {
  const [first, second] = [Promise.withResolvers<never>(), Promise.withResolvers<never>()];
  let asked = 0;

  const client = {
    open: () => {
      asked += 1;

      return [first, second][asked - 1]?.promise ?? Promise.reject(new Error("the third"));
    },
  };

  const tryOnce = openCanvas(Plan).pipe(
    Effect.scoped,
    Effect.flip,
    Effect.map(({ message }) => message),
    Effect.provideService(CanvasClient, client),
  );

  const waiting = Effect.runFork(tryOnce);

  await sees(() => asked, 1);

  const refused = runPromise(tryOnce);

  await sees(() => asked, 2);
  await runPromise(Fiber.interrupt(waiting));
  second.reject(new Error("open already"));
  expect(await refused).toContain("open already");

  const third = runPromise(tryOnce);

  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
  expect(asked).toBe(2);
  first.reject(new Error("too late"));
  expect(await third).toContain("the third");
});

test("a new try after a time limit opens when the first one is gone, and saves", async () => {
  const loads = Promise.withResolvers<void>();
  let tries = 0;

  const before = (_: string, step: string) =>
    step === "load" && (tries += 1) === 1 ? loads.promise : Promise.resolve();

  const device = newDevice(undefined, { records: new Map(), locks: new Set(), before });
  const { layer, line, opened } = newClient(device);

  const saved = runPromise(
    Effect.gen(function* () {
      const plan = yield* openCanvas(Plan).pipe(
        Effect.timeout("20 millis"),
        Effect.catchTag("TimeoutError", () => openCanvas(Plan)),
      );

      yield* plan.loaded;

      return yield* plan.edit(Task.create({ title: "Ship", week: 1 }));
    }).pipe(Effect.scoped, Effect.provide(layer)),
  );

  await new Promise((resolve) => {
    setTimeout(resolve, 60);
  });
  expect(opened).toEqual(["plan"]);
  loads.resolve();

  const [first, second] = [await line(0), await line(1)];

  expect(opened).toEqual(["plan", "plan"]);
  await sees(() => first.state, "closed");
  greet(second, []);
  await arrives(second, 1);
  saves(second, 1);
  expect(await saved).toMatchObject({ status: "saved" });
  expect([sent(first), sent(second)]).toEqual([0, 1]);
});

test("a canvas that cannot open says why", async () => {
  const cause = new Error("this browser keeps nothing");

  const failed = await runPromise(
    openCanvas(Plan, { id: "mine" }).pipe(
      Effect.scoped,
      Effect.provideService(CanvasClient, { open: () => Promise.reject(cause) }),
      Effect.flip,
    ),
  );

  expect(failed).toMatchObject({
    ...{ _tag: "CanvasNotOpened", cause },
    message: "The canvas mine did not open: this browser keeps nothing",
  });
});

test("what goes wrong later goes to the log", async () => {
  const problems: Array<unknown> = [];
  const problem = new Error("the server sent nonsense");

  const log = Logger.layer([
    Logger.make(({ message }) => {
      problems.push(message);
    }),
  ]);

  await runPromise(
    openCanvas(Plan).pipe(
      Effect.flip,
      Effect.scoped,
      Effect.provideService(CanvasClient, {
        open: (_, __, report) => {
          report(problem);

          return Promise.reject(problem);
        },
      }),
      Effect.provide(log),
    ),
  );
  expect(problems.flat()).toEqual([problem]);
});

test("wrong uses of a canvas do not compile", async () => {
  const { canvas } = await openIn(Plan, newClient().layer);
  const Sticker = defineNode("sticker", { fields: {}, size: { width: 1, height: 1 } });

  const wrong = [
    // @ts-expect-error the plan has no stickers
    () => canvas.edit(Sticker.create({})),
    // @ts-expect-error one of the two is no node of the plan
    () => canvas.edit([Task.create({ title: "fine" }), Sticker.create({})]),
    // @ts-expect-error the plan has no stickers
    () => canvas.list(Sticker),
    // @ts-expect-error a refused edit has no nodes
    (): Effect.Effect<{ nodes: unknown }> => canvas.edit(Task.create({ title: "Ship" })),
    // @ts-expect-error mustSave can fail
    (): Effect.Effect<unknown> => mustSave(canvas.edit(Task.create({ title: "Ship" }))),
    // @ts-expect-error nobody gave a client
    () => runPromise(Effect.scoped(openCanvas(Plan))),
  ];

  expect(wrong).toHaveLength(6);
});

test("a hold ends with its scope, and a page can watch it", async () => {
  const { canvas, server } = await livePlan(task("one"));
  const scope = runSync(Scope.make());
  const [one] = await runPromise(canvas.list(Task));

  const hand = await runPromise(
    canvas.hold([one?.id ?? expect.fail("there is no task")]).pipe(Scope.provide(scope)),
  );

  const seen: Array<boolean> = [];

  const watching = runFork(
    Stream.runForEach(canvas.watch(hand.isGranted), (is) => Effect.sync(() => seen.push(is))),
  );

  const said = () =>
    server.said.flatMap(({ kind }) =>
      kind.case === "hold" ? [`${kind.value.over ? "over" : "hold"} ${kind.value.grab}`] : [],
    );

  expect(said()).toEqual(["hold 1"]);
  await sees(() => seen, [false]);
  server.tell({ case: "holdGranted", value: { grab: 1, lifeMs: 4000 } });
  await sees(() => seen, [false, true]);
  await runPromise(Scope.close(scope, Exit.void));
  await sees(() => seen, [false, true, false]);
  await sees(said, ["hold 1", "over 1"]);
  await runPromise(Fiber.interrupt(watching));
});
