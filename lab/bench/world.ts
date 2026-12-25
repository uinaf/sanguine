import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ask, openCore, StateCopy } from "@sanguine.build/core";
import type { Reading } from "@sanguine.build/journal";
import {
  type CanvasObject,
  type Change,
  decodeEntry,
  type RefusalReason,
} from "@sanguine.build/proto/v1";

import { readBuilt } from "../../tools/built.ts";
import { openStorage } from "../storage.ts";
import { type CoreWork, watchCores } from "./allocations.ts";
import { apply, type Canvas, compare, type Difference } from "./canvas.ts";
import { runOut } from "./clock.ts";
import { readLoad, settleMemory } from "./load.ts";
import type { Inside, Load } from "./orders.ts";
import { newServer } from "./server.ts";
import { countSyncs } from "./syncs.ts";
import { newTabs, type Tab, type Traffic } from "./tabs.ts";

const secondMs = 1000;

const lab = { canvas: "lab", author: "visitor" };

export type Work = { traffic: Traffic; syncs: number; server: Inside; tabs: CoreWork };

export type NewEdit = {
  tab: Tab;
  changes: ReadonlyArray<Change>;
  /** The server must refuse it, for this reason. Without one, it must save it. */
  refused?: RefusalReason;
};

/** What a workload can do. It never sees a count. */
export type World = {
  readonly startServer: () => Promise<void>;
  readonly stopServer: () => Promise<void>;
  readonly openTab: () => Promise<Tab>;
  /** Ends when the edit is saved and every tab has it. */
  readonly change: (tab: Tab, changes: ReadonlyArray<Change>) => Promise<void>;
  /**
   * The server gets all of these edits at once, in this order. So the first one is a batch, and the
   * others wait for it and are the next batch. Ends like `change`.
   */
  readonly together: (edits: ReadonlyArray<NewEdit>) => Promise<void>;
  /** Ends when the server refused the edit for this reason, and the person has seen it. */
  readonly refuse: (
    tab: Tab,
    changes: ReadonlyArray<Change>,
    reason: RefusalReason,
  ) => Promise<void>;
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
   * Something that repeats never ends, so it stops at the limit. The clock of the tabs stands
   * still while they wait for `comeBack`, or they would come back in here.
   */
  readonly rest: (limitMs: number) => Promise<void>;
  readonly checkTabs: () => Difference | undefined;
  /** Stops the server and reads its log through the journal, as the next server would. */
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

const nameEntry = (position: number, edit: string, author: string): string =>
  `position ${position}: edit ${edit} by ${author}`;

function describe(position: number, bytes: Uint8Array): string {
  const entry = decodeEntry(bytes);

  return entry.ok
    ? nameEntry(
        position,
        `${entry.value.clientId}/${entry.value.editNumber}`,
        entry.value.author.id,
      )
    : `position ${position}: an unreadable entry`;
}

async function readLog(file: string): Promise<Reading> {
  const { journal, close } = openStorage(file, randomUUID);

  try {
    const { history } = await journal.claim(lab.canvas);

    const from = { canvas: lab.canvas, log: "", history };
    const whole = await journal.read(from, 0);

    while (whole.tag === "entries" && whole.entries.length < whole.head) {
      const part = await journal.read(from, whole.entries.length);

      if (part.tag !== "entries") {
        return part;
      }

      whole.entries.push(...part.entries);
    }

    return whole;
  } finally {
    close();
  }
}

const find = (tab: Tab, name: string) => tab.client.picture().list.find(({ key }) => key === name);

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
  let misplaced: Difference | undefined;

  async function send({ tab, changes, refused }: NewEdit): Promise<string> {
    if (refused === undefined) {
      for (const change of changes) {
        apply(expected, change, lab.author);
      }
    }

    const name = `${tab.clientId()}/${await tab.client.change(changes)}`;

    if (refused === undefined) {
      edits.push(name);
    }

    return name;
  }

  async function ends({ tab, refused }: NewEdit, name: string): Promise<void> {
    let end: string | RefusalReason | undefined;
    let told: number | undefined;

    await tabs.until(() => {
      const item = find(tab, name);

      end = item?.state === "refused" ? item.reason : item?.state;
      told = item?.state === "saved" ? item.position : undefined;

      return item?.state === "saved"
        ? item.position !== undefined
        : item !== undefined && item.state !== "waiting";
    }, `the end of edit ${name}`);

    if (end !== (refused ?? "saved")) {
      throw new Error(`edit ${name} ended as ${end}, not as ${refused ?? "saved"}`);
    }

    const position = refused === undefined ? edits.indexOf(name) + 1 : undefined;

    if (told !== position) {
      misplaced ??= {
        expected: `edit ${name} is saved at position ${position}`,
        got: `the page says position ${told}`,
      };
    }

    await tab.client.seen(name);
  }

  async function change(edit: NewEdit): Promise<void> {
    await ends(edit, await send(edit));
    await tabs.settle();
  }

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
    change: (tab, changes) => change({ tab, changes }),
    refuse: (tab, changes, refused) => change({ tab, changes, refused }),
    together: async (all) => {
      const names: Array<string> = [];

      await server.hold();

      for (const edit of all) {
        names.push(await send(edit));
        await server.holds(names.length);
      }

      await server.release();

      for (const [index, edit] of all.entries()) {
        await ends(edit, names[index] ?? "");
      }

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

  async function rest(limitMs: number): Promise<void> {
    if (!server.isRunning()) {
      return;
    }

    await runOut(limitMs, [
      {
        next: async () => {
          await tabs.settle();

          return areAway ? undefined : tabs.clock.next();
        },
        pass: async (ms) => {
          if (!areAway) {
            await tabs.pass(ms);
          }
        },
      },
      {
        next: async () => (await server.look()).nextMs,
        pass: async (ms) => {
          await server.pass(ms);
        },
      },
    ]);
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

      return misplaced;
    },
    checkFile: async () => {
      await server.stop();

      const reading = await readLog(join(folder, "lab.db"));

      if (reading.tag !== "entries") {
        return {
          expected: "a log from position 1",
          got:
            reading.tag === "starts_at" ? `a log from position ${reading.position}` : reading.tag,
        };
      }

      const got = reading.entries.map(({ position, entry }) => describe(position, entry));
      const right = edits.map((name, index) => nameEntry(index + 1, name, lab.author));
      const length = Math.max(got.length, right.length);
      const wrong = Array.from({ length }).findIndex((_, index) => got[index] !== right[index]);

      return wrong === -1
        ? compare(
            expected,
            await readCanvas(
              module,
              reading.entries.map(({ entry }) => entry),
            ),
          )
        : {
            expected: `${right.length} entries, and ${right[wrong] ?? "nothing more"}`,
            got: `${got.length} entries, and ${got[wrong] ?? "nothing more"}`,
          };
    },
    close: async () => {
      await tabs.close();
      server.kill();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
