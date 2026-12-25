import { join } from "node:path";

import { Effect, Exit, Layer, Logger, Scope } from "effect";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  ask,
  deadlineMs,
  freePort,
  newFolder,
  openTab,
  sees,
  start,
} from "../../server/test/harness.ts";
import { LocalServer, type ServerProblem } from "../src/server.ts";
import { Plan } from "./plan.ts";
import { maker, Step } from "./serve.ts";

const startApp = (folder: string, ...args: ReadonlyArray<string>) =>
  start("../../effect/test/app.ts", folder, args);

const press = (port: number, name: string) =>
  ask({
    ...{ port, method: "POST", path: `/sanguine/agents/${name}` },
    origin: `http://localhost:${port}`,
  });

const words = (port: number) => [
  `Canvas "plan"  http://localhost:${port}`,
  "Saved in       .sanguine/canvas.db",
  "Agent          Maker: Make a task. Start it on the page.",
  "Agent          Sleeper: Wait for ever. Start it on the page.",
  "Ctrl+C stops the server. What is saved stays.",
];

async function open(layer: Layer.Layer<LocalServer, ServerProblem>) {
  const logged: Array<unknown> = [];
  const scope = await Effect.runPromise(Scope.make());
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void));

  onTestFinished(close);

  const logger = Logger.make(({ message }) => {
    logged.push(message);
  });

  const exit = await Effect.runPromiseExit(
    Layer.build(layer).pipe(Scope.provide(scope), Effect.provide(Logger.layer([logger]))),
  );

  return { exit, logged, close };
}

test("the layer runs an agent with its services, logs how it ended, and ends with its scope", async () => {
  const port = await freePort();

  const server = LocalServer.layer({
    ...{ canvases: [Plan], port, file: join(newFolder(), "canvas.db") },
    agents: [maker],
    page: async () => ({ middlewares: () => {}, close: () => Promise.reject(new Error("stuck")) }),
  });

  const { exit, logged, close } = await open(
    server.pipe(Layer.provide(Layer.succeed(Step, { weeks: 7 }))),
  );

  expect(Exit.isSuccess(exit)).toBe(true);

  const tab = await openTab(port);

  expect((await press(port, "Maker")).status).toBe(202);
  await sees(() => logged, [['Maker started on "plan".'], ["Maker is done. 1 edit saved."]]);
  await sees(
    () =>
      [...tab.picture().objects.values()].flatMap(({ fields }) =>
        fields.flatMap(({ name, value: { kind } }) =>
          name === "week" && kind.case === "whole" ? [kind.value] : [],
        ),
      ),
    [7],
  );
  await close();
  expect(logged.slice(2)).toEqual([[new Error("the page did not close")]]);
  await sees(() => tab.picture().connection, "offline");
  await expect(ask({ port })).rejects.toThrow("ECONNREFUSED");
});

test("a server asks in its type for the services of its agents", () => {
  const program = LocalServer.launch({ canvases: [Plan], agents: [maker] });

  // @ts-expect-error: nobody gave it the service Step
  const alone: Effect.Effect<never, ServerProblem> = program;

  const complete: Effect.Effect<never, ServerProblem> = program.pipe(
    Effect.provideService(Step, { weeks: 1 }),
  );

  expect([alone, complete].every(Effect.isEffect)).toBe(true);
});

test("a mistake at the start is a defect, and leaves neither the port nor the file open", async () => {
  const port = await freePort();
  const options = { canvases: [Plan], port, file: join(newFolder(), "canvas.db") } as const;
  const mistake = new Error("the page has a mistake");
  const failed = await open(LocalServer.layer({ ...options, page: () => Promise.reject(mistake) }));

  expect(failed.exit).toEqual(Exit.die(mistake));
  expect(Exit.isSuccess((await open(LocalServer.layer(options))).exit)).toBe(true);
});

test("Ctrl+C interrupts the agents, and ends the program with the code 0", async () => {
  const port = await freePort();
  const app = startApp(newFolder(), String(port));

  await app.ready;
  expect((await press(port, "Sleeper")).status).toBe(202);
  await expect
    .poll(() => app.texts.output, { timeout: deadlineMs })
    .toContain('Sleeper started on "plan".');
  app.kill("SIGINT");
  expect(await app.ended).toEqual({ code: 0, signal: null });

  const lines = app.texts.output.split("\n");

  expect(lines.slice(0, 5)).toEqual(words(port));
  expect(lines.slice(5)).toEqual([
    expect.stringContaining('Sleeper started on "plan".'),
    expect.stringContaining("the sleeper was woken"),
    expect.stringContaining("Sleeper was stopped. 0 edits saved."),
    "Stopped.",
    "",
  ]);
  expect(app.texts.problems).toBe("");
});

test("each person has an address, and the program names them all", async () => {
  const app = startApp(newFolder(), "0", "for two");

  await app.ready;

  const lines = app.texts.output.split("\n").slice(0, 2);
  const ports = lines.map((line) => Number(/http:\/\/localhost:(?<port>\d+)$/u.exec(line)?.[1]));

  expect(lines).toEqual([
    `Canvas "plan" as Ada  http://localhost:${ports[0]}`,
    `Canvas "plan" as Ben  http://localhost:${ports[1]}`,
  ]);
  expect(new Set(ports).size).toBe(2);

  for (const port of ports) {
    expect((await ask({ port })).status, "there is a server without a page").toBe(404);
  }

  app.kill("SIGINT");
  expect(await app.ended).toEqual({ code: 0, signal: null });
});

test("a second signal ends a server whose page does not close", async () => {
  const port = await freePort();
  const app = startApp(newFolder(), String(port), "with a page");

  await app.ready;
  app.kill("SIGTERM");
  await expect
    .poll(async () => ask({ port }).catch(() => "closed"), { timeout: deadlineMs })
    .toBe("closed");
  app.kill("SIGINT");
  expect(await app.ended).toEqual({ code: null, signal: "SIGINT" });
});

test("what a person can put right is one sentence and the code 1", async () => {
  const folder = newFolder();
  const first = startApp(folder, String(await freePort()));

  await first.ready;

  const second = startApp(folder, String(await freePort()));

  second.ready.catch(() => {});
  expect(await second.ended).toEqual({ code: 1, signal: null });
  expect(second.texts).toEqual({
    output: "",
    problems:
      'Another program has .sanguine/canvas.db open. Stop it first, or choose another file with the option "file".\n',
  });
});

test("a mistake in the program ends it with its stack and the code 1", async () => {
  const app = startApp(newFolder(), "0", "broken");

  expect(await app.ended).toEqual({ code: 1, signal: null });
  expect(app.texts.output).toBe("");
  expect(app.texts.problems).toMatch(/^Error: a mistake in the program\n\s+at serve/u);
});
