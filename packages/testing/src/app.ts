import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { type LiveCanvas, openOn } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

import { appPorts, startMs } from "./budget.ts";
import { reservePort } from "./port.ts";
import { type Running, startProcess } from "./process.ts";
import { newTab } from "./tab.ts";

/** A server of yours in a process of its own. It ends with the test, and its folder goes with it. */
export type App = AsyncDisposable & {
  /** The page of the first person. */
  readonly url: string;
  /** The empty folder in which the server was started. */
  readonly folder: string;
  /** What the server has printed since its last start. */
  readonly output: () => string;
  /**
   * The canvas that a page of this person has, once it has loaded. Without a name, it is the first
   * person. Without a server, it waits for the next start.
   */
  readonly openTab: <C extends AnyCanvas>(canvas: C, person?: string) => Promise<LiveCanvas<C>>;
  /** What the button on the page does. It fails with the answer of the server when it does not start. */
  readonly startAgent: (name: string, person?: string) => Promise<void>;
  /** As `kill -9` does. Tabs stay open and wait for the next start. */
  readonly kill: () => Promise<void>;
  /** Starts it again after a kill, on the same port and in the same folder. */
  readonly start: () => Promise<void>;
};

type Started = { readonly running: Running; readonly pages: ReadonlyMap<string, string> };

const pageLine = /^Canvas ".*?"(?: as (?<person>.*?))? {2,}(?<url>http:\/\/localhost:\d+)$/gmu;

const readPages = (printed: string): ReadonlyMap<string, string> =>
  new Map(
    [...printed.matchAll(pageLine)].map(({ groups }) => [
      groups?.["person"] ?? "you",
      groups?.["url"] ?? "",
    ]),
  );

async function launch(program: string, folder: string, port: number, env: Env): Promise<Started> {
  const running = startProcess(program, { cwd: folder, env: { ...env, PORT: String(port) } });
  const waited = new AbortController();

  const late = sleep(startMs, undefined, { signal: waited.signal }).then(() => {
    throw new Error(`${program} did not say within ${startMs / 1000} seconds where its page is`);
  });

  late.catch(() => {});

  try {
    await Promise.race([running.ready, late]);

    const pages = readPages(running.texts.output);

    if (pages.size === 0) {
      throw new Error(`${program} printed no address of a canvas: ${running.texts.output}`);
    }

    return { running, pages };
  } catch (error) {
    running.kill("SIGKILL");
    await running.ended;
    throw error;
  } finally {
    waited.abort();
  }
}

type Env = Readonly<Record<string, string>>;

/**
 * Starts a file that calls `startLocalServer`. The file takes its port from `PORT`, and saves in the
 * folder where it runs. A path counts from the folder of the test run, and a URL does not.
 */
export async function startApp(
  file: string | URL,
  { env = {} }: { readonly env?: Env } = {},
): Promise<App> {
  const path = String(file);
  const program = path.startsWith("file:") ? fileURLToPath(path) : resolve(path);

  await using parts = new AsyncDisposableStack();

  const folder = await mkdtemp(join(tmpdir(), "sanguine-app-"));

  parts.defer(() => rm(folder, { recursive: true, force: true }));

  const { port, free } = await reservePort(appPorts);

  parts.defer(free);

  let { running, pages } = await launch(program, folder, port, env);
  const [url = ""] = pages.values();

  const kill = async () => {
    running.kill("SIGKILL");
    await running.ended;
  };

  parts.defer(kill);

  const pageOf = (person?: string): string => {
    const page = person === undefined ? url : pages.get(person);

    if (page === undefined) {
      throw new Error(`This app has no person "${person}", only ${[...pages.keys()].join(", ")}.`);
    }

    return page;
  };

  const open = parts.move();

  return {
    ...{ url, folder, kill },
    output: () => running.texts.output,
    openTab: async (canvas, person) => {
      pageOf(person);

      const live = await openOn(
        canvas,
        canvas.name,
        newTab(() => pageOf(person), canvas.name),
      );

      open.use(live);
      await live.loaded;

      return live;
    },
    startAgent: async (name, person) => {
      const page = pageOf(person);

      const answer = await fetch(`${page}/sanguine/agents/${encodeURIComponent(name)}`, {
        ...{ method: "POST", headers: { origin: page } },
      });

      if (!answer.ok) {
        throw new Error(`${name} did not start: ${(await answer.text()).trim()}`);
      }
    },
    start: async () => {
      if (!running.isOver()) {
        throw new Error("The app still runs. Kill it first.");
      }

      ({ running, pages } = await launch(program, folder, port, env));
    },
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}
