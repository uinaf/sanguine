import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ask, openCore, StateCopy } from "@sanguine.build/core";
import { type CanvasObject, type Change, decodeEntry } from "@sanguine.build/proto/v1";
import { array, instance, object, parse } from "valibot";

import { readBuilt } from "../../tools/built.ts";
import { type CoreWork, watchCores } from "./allocations.ts";
import { apply, type Canvas, compare, type Difference } from "./canvas.ts";
import { readLoad, settleMemory } from "./load.ts";
import type { Inside, Load } from "./orders.ts";
import { newServer } from "./server.ts";
import { countSyncs } from "./syncs.ts";
import { newTabs, type Tab, type Traffic } from "./tabs.ts";

const secondMs = 1000;
const longestRestMs = 10 * 60 * secondMs;
const Rows = array(object({ entry: instance(Uint8Array) }));

export type Work = { traffic: Traffic; syncs: number; server: Inside; tabs: CoreWork };

/** What a workload can do. It never sees a count. */
export type World = {
  readonly startServer: () => Promise<void>;
  readonly stopServer: () => Promise<void>;
  readonly openTab: () => Promise<Tab>;
  /** Ends when the edit is saved and every tab has it. */
  readonly change: (tab: Tab, changes: ReadonlyArray<Change>) => Promise<void>;
  /** Brings back every tab that lost the server. No tab comes back before this. */
  readonly comeBack: () => Promise<void>;
  readonly pass: (ms: number) => Promise<void>;
};

export type State = { objects: Array<number>; tabsClockMs: number; serverClockMs: number };

export type Watched = {
  readonly world: World;
  readonly look: () => Promise<Work>;
  /** Gives the garbage of both processes back. Then it says what each used so far. */
  readonly settle: () => Promise<{ server: Load; tabs: Load }>;
  /** What the workload stands on, read from the tabs and from both clocks. */
  readonly state: () => Promise<State>;
  /**
   * Lets the simulated time run until no timer waits, so that work that was put off happens now.
   * Something that repeats never ends, so it stops after ten minutes. The clock of the tabs stands
   * still while they wait for `comeBack`, or they would come back in here.
   */
  readonly rest: () => Promise<void>;
  readonly checkTabs: () => Difference | undefined;
  /** Stops the server and reads its file. */
  readonly checkFile: () => Promise<Difference | undefined>;
  readonly close: () => Promise<void>;
};

const tabCores = watchCores();

async function readCanvas(
  module: WebAssembly.Module,
  entries: Array<Uint8Array>,
): Promise<Array<CanvasObject>> {
  const core = await openCore(module);
  const loaded = ask(core, { case: "load", value: { after: 0, entries } });
  const found: Array<CanvasObject> = [];

  if (loaded.case !== "done") {
    throw new Error(`the core does not take the stored entries: ${loaded.case}`);
  }

  for (let page = 0; ; page += 1) {
    const output = ask(core, { case: "read", value: { copy: StateCopy.confirmed, page } });

    if (output.case !== "view") {
      throw new Error(`the core does not show the stored canvas: ${output.case}`);
    }

    found.push(...output.value.objects);

    if (!output.value.more) {
      return found;
    }
  }
}

function nameOf(bytes: Uint8Array): string {
  const entry = decodeEntry(bytes);

  return entry.ok ? `${entry.value.clientId}/${entry.value.editNumber}` : "an unreadable entry";
}

export async function openWorld(): Promise<Watched> {
  const module = await WebAssembly.compile(await readBuilt("core"));

  tabCores.forget();

  const folder = await mkdtemp(join(tmpdir(), "sanguine-bench-"));
  const syncs = await countSyncs(folder);
  const server = await newServer(folder, syncs);
  const tabs = newTabs(server.port, module);
  const expected: Canvas = new Map();
  const edits: Array<string> = [];
  let areAway = false;
  let early: Difference | undefined;

  const world: World = {
    startServer: server.start,
    stopServer: async () => {
      areAway = true;
      await server.stop();
      await tabs.until(
        () => tabs.all.every(({ client }) => client.picture().connection === "offline"),
        "every tab noticing the end of the server",
      );
    },
    openTab: async () => {
      const tab = await tabs.open();

      await tabs.settle();

      return tab;
    },
    change: async (tab, changes) => {
      for (const change of changes) {
        apply(expected, change);
      }

      const edit = await tab.client.change(changes);

      const name = `${tab.clientId()}/${edit}`;

      edits.push(name);
      await tabs.until(
        () =>
          tab.client
            .picture()
            .list.some(
              (item) => item.key === name && item.state === "saved" && item.position !== undefined,
            ),
        `saving edit ${edit}`,
      );
      await tab.client.seen(name);
      await tabs.settle();
    },
    comeBack: async () => {
      const back = tabs.all.filter(({ client }) => client.picture().connection !== "offline");

      if (back.length > 0) {
        early ??= {
          expected: "every tab is offline until the step in which it comes back",
          got: `${back.length} of ${tabs.all.length} tabs came back before it`,
        };
      }

      areAway = false;
      await tabs.comeBack();
      await tabs.settle();
    },
    pass: async (ms) => {
      for (let left = ms; left > 0; left -= secondMs) {
        await tabs.pass(Math.min(left, secondMs));
        await server.pass(Math.min(left, secondMs));
      }

      await tabs.settle();
    },
  };

  async function rest(): Promise<void> {
    for (let left = longestRestMs; server.isRunning();) {
      await tabs.settle();

      const { nextMs } = await server.look();

      const waits = [nextMs, areAway ? undefined : tabs.clock.next()].filter(
        (wait) => wait !== undefined,
      );

      const ms = Math.min(left, ...waits);

      if (waits.length === 0 || ms <= 0) {
        return;
      }

      if (!areAway) {
        await tabs.pass(ms);
      }

      await server.pass(ms);
      left -= ms;
    }
  }

  return {
    world,
    rest,
    state: async () => ({
      objects: tabs.all.map(({ client }) => client.picture().objects.length),
      tabsClockMs: tabs.clock.now(),
      serverClockMs: (await server.look()).clockMs,
    }),
    look: async () => ({
      server: await server.look(),
      traffic: tabs.traffic(),
      syncs: syncs.read(),
      tabs: tabCores.look(),
    }),
    settle: async () => {
      const { load } = await server.settle();

      settleMemory();

      return { server: load, tabs: readLoad(tabCores.memoryKiB()) };
    },
    checkTabs: () => {
      if (early !== undefined) {
        return early;
      }

      for (const { client } of tabs.all) {
        const { objects, list, isStuck } = client.picture();

        if (isStuck || list.length > 0) {
          return {
            expected: "a working core and no edit on the list",
            got: `${isStuck ? "a stuck" : "a working"} core and ${list.length} on the list`,
          };
        }

        const difference = compare(expected, objects);

        if (difference !== undefined) {
          return difference;
        }
      }

      return undefined;
    },
    checkFile: async () => {
      await server.stop();

      const database = new DatabaseSync(join(folder, "lab.db"), { readOnly: true });

      try {
        const entries = parse(
          Rows,
          database.prepare("SELECT entry FROM entry ORDER BY position").all(),
        ).map(({ entry }) => entry);

        const names = entries.map(nameOf);
        const wrong = names.findIndex((name, index) => name !== edits[index]);

        return wrong !== -1 || names.length !== edits.length
          ? {
              expected: `${edits.length} stored edits, each once and in order`,
              got: `${names.length} stored edits, and the first wrong one is number ${wrong + 1}`,
            }
          : compare(expected, await readCanvas(module, entries));
      } finally {
        database.close();
      }
    },
    close: async () => {
      await tabs.close();
      server.kill();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
