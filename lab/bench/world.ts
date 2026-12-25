import { largestName } from "@sanguine.build/core/inside";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

import {
  ask,
  openCore,
  savedEditIn,
  StateCopy,
  withWriters,
  type WrittenObject,
} from "@sanguine.build/core";
import { type Change, decodeEntry, type RefusalReason } from "@sanguine.build/proto/v1";
import { array, type InferOutput, instance, number, object, parse } from "valibot";

import { readBuilt } from "../../tools/built.ts";
import { openStorage } from "../storage.ts";
import { type CoreWork, watchCores } from "./allocations.ts";
import { apply, type Canvas, compare, hasChange, inByteOrder, type Difference } from "./canvas.ts";
import { runOut } from "./clock.ts";
import { readLoad, settleMemory } from "./load.ts";
import type { Inside, Load } from "./orders.ts";
import { newServer } from "./server.ts";
import { countSyncs } from "./syncs.ts";
import { newTabs, type Tab, type Traffic } from "./tabs.ts";

const secondMs = 1000;
const snapshotLimitMs = 60_000;

const lab = { canvas: "lab", author: "visitor" };

export type Work = { traffic: Traffic; syncs: number; server: Inside; tabs: CoreWork };

export type NewEdit = {
  tab: Tab;
  changes: ReadonlyArray<Change>;
  /** The server must refuse it, for this reason. Without one, it must save it. */
  refused?: RefusalReason;
};

/** An edit from before the workload, by anybody. */
export type OldEdit = { author: string; changes: ReadonlyArray<Change> };

/** What a workload can do. It never sees a count. */
export type World = {
  /**
   * Puts these edits into an empty log, one entry each, before the first start of the server. In the
   * lab every tab has the same author, so this is the only way to a canvas by many people.
   */
  readonly write: (edits: ReadonlyArray<OldEdit>) => Promise<void>;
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
  /**
   * Makes these edits while the server is away. Then it starts, every tab comes back, and the server
   * gets all of them at once. Ends like `change`.
   */
  readonly afterStop: (edits: ReadonlyArray<NewEdit>) => Promise<void>;
  /** Ends when the server refused the edit for this reason, and the person has seen it. */
  readonly refuse: (
    tab: Tab,
    changes: ReadonlyArray<Change>,
    reason: RefusalReason,
  ) => Promise<void>;
  /** Brings back every tab that lost the server. No tab comes back before this. */
  readonly comeBack: () => Promise<void>;
  readonly pass: (ms: number) => Promise<void>;
  /** Ends when a checked snapshot is stored. No simulated time passes until then. */
  readonly untilSnapshot: () => Promise<void>;
};

/**
 * `counted`: after each step the bench asks both sides until nothing moves, so that every count is
 * exact. `timed`: a step ends when the pages have what it changed, and nobody asks.
 */
export type How = "counted" | "timed";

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
  /**
   * Stops the server and reads its log from the file. It does not ask the journal, because a timed
   * run puts this bench into an older build too, whose journal may have other calls.
   */
  readonly checkFile: () => Promise<Difference | undefined>;
  readonly close: () => Promise<void>;
};

const tabCores = watchCores();

async function readCanvas(
  module: WebAssembly.Module,
  entries: Array<Uint8Array>,
): Promise<Array<WrittenObject>> {
  const core = await openCore(module);
  const loaded = ask(core, { case: "load", value: { after: 0, entries } });
  const found: Array<WrittenObject> = [];

  if (loaded.case !== "done") {
    throw new Error(`the core does not take the stored entries: ${loaded.case}`);
  }

  for (let page = 0; ; page += 1) {
    const output = ask(core, { case: "read", value: { copy: StateCopy.confirmed, page } });

    if (output.case !== "view") {
      throw new Error(`the core does not show the stored canvas: ${output.case}`);
    }

    found.push(...withWriters(output.value));

    if (!output.value.more) {
      return found;
    }
  }
}

const nameEntry = (position: number, edit: string, author: string): string =>
  `position ${position}: edit ${edit} by ${author}`;

function describe(position: number, bytes: Uint8Array): string {
  const [entry, edit] = [decodeEntry(bytes), savedEditIn(bytes)];
  const author = entry.ok ? entry.value.writers[0]?.id : undefined;

  return edit !== undefined && author !== undefined
    ? nameEntry(position, `${edit.clientId}/${edit.number}`, author)
    : `position ${position}: an unreadable entry`;
}

const Rows = array(object({ position: number(), entry: instance(Uint8Array) }));

function readLog(file: string): InferOutput<typeof Rows> {
  const database = new DatabaseSync(file);

  try {
    return parse(
      Rows,
      database
        .prepare(
          "SELECT position, entry FROM entry WHERE canvas = ? AND log = '' ORDER BY position",
        )
        .all(lab.canvas),
    );
  } finally {
    database.close();
  }
}

function hasSnapshot(file: string): boolean {
  const database = new DatabaseSync(file, { readOnly: true });

  try {
    const checked = database.prepare(
      "SELECT 1 FROM snapshot WHERE canvas = ? AND state = 'checked'",
    );

    return checked.get(lab.canvas) !== undefined;
  } finally {
    database.close();
  }
}

const find = (tab: Tab, name: string) => tab.client.picture().list.find(({ key }) => key === name);

export async function openWorld(takesSnapshots: boolean, how: How): Promise<Watched> {
  const module = await WebAssembly.compile(await readBuilt("core"));

  tabCores.forget();

  const folder = await mkdtemp(join(tmpdir(), "sanguine-bench-"));
  const syncs = await countSyncs(folder);
  const server = await newServer(folder, syncs, takesSnapshots, how);
  const tabs = newTabs(server.port, module);
  const expected: Canvas = new Map();
  const edits: Array<{ name: string; author: string }> = [];
  let areAway = false;
  let early: Difference | undefined;
  let misplaced: Difference | undefined;

  async function settle(): Promise<void> {
    for (let before = 0, now = -1; before !== now;) {
      before = now;
      await tabs.settle();

      if (server.isRunning()) {
        await server.look();
      }

      const { messagesToServer, messagesToTabs } = tabs.traffic();

      now = messagesToServer + messagesToTabs;
    }
  }

  async function finish(edits: ReadonlyArray<NewEdit>): Promise<void> {
    if (how === "counted") {
      await settle();

      return;
    }

    const last = edits.findLast(({ refused }) => refused === undefined)?.changes.at(-1);

    if (last !== undefined) {
      await tabs.until(
        () => tabs.all.every(({ client }) => hasChange(client.picture().objects, last)),
        "every tab having the edit",
      );
    }
  }

  async function send({ tab, changes, refused }: NewEdit): Promise<string> {
    if (refused === undefined) {
      for (const change of changes) {
        apply(expected, change, lab.author);
      }
    }

    const name = await tab.client.add({ kind: "changes", changes });

    if (refused === undefined) {
      edits.push({ name, author: lab.author });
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

    const position =
      refused === undefined ? edits.findIndex((edit) => edit.name === name) + 1 : undefined;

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
    await finish([edit]);
  }

  async function write(old: ReadonlyArray<OldEdit>): Promise<void> {
    const core = await openCore(module);
    const entries: Array<Uint8Array> = [];

    for (const { author, changes } of old) {
      const number = entries.length + 1;

      const edit = {
        clientId: "before",
        number,
        run: 0,
        countsIn: "",
        ...largestName,
        digest: new Uint8Array(32),
        changes,
      };

      const output = ask(core, {
        case: "decide",
        value: {
          ...{ savedAt: 1, heldIds: [] },
          proposals: [{ sender: { id: author }, oldestOpenEdit: number, edit }],
        },
      });

      if (output.case !== "toStore") {
        throw new Error(`the core does not take edit ${number} from before: ${output.case}`);
      }

      entries.push(...output.value.entries);
      ask(core, { case: "stored", value: { head: number } });
      edits.push({ name: `before/${number}`, author });

      for (const change of changes) {
        apply(expected, change, author);
      }
    }

    const { journal, close } = openStorage(join(folder, "lab.db"), randomUUID);
    const { history, fence, head: expectedHead } = await journal.claim(lab.canvas);
    const owner = { canvas: lab.canvas, history, fence };
    const batch = { ...owner, log: "", expectedHead, batchId: randomUUID(), entries };
    const { tag } = await journal.commit(batch);

    close();

    if (tabs.all.length === 0) {
      tabCores.forget();
    }

    if (tag !== "stored") {
      throw new Error(`the journal does not take the edits from before: ${tag}`);
    }
  }

  async function comeBack(): Promise<void> {
    const back = tabs.all.filter(({ client }) => client.picture().connection !== "offline");

    if (back.length > 0) {
      early ??= {
        expected: "every tab is offline until the step in which it comes back",
        got: `${back.length} of ${tabs.all.length} tabs came back before it`,
      };
    }

    areAway = false;
    await tabs.comeBack();
    await settle();
  }

  async function endAll(all: ReadonlyArray<NewEdit>, names: ReadonlyArray<string>): Promise<void> {
    for (const [index, edit] of all.entries()) {
      await ends(edit, names[index] ?? "");
    }

    await settle();
  }

  const world: World = {
    write,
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

      await finish([]);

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

      await endAll(all, names);
    },
    afterStop: async (all) => {
      const names: Array<string> = [];

      for (const edit of all) {
        names.push(await send(edit));
      }

<<<<<<< HEAD
      await server.start();
      await server.hold();
      await comeBack();
      await server.holds(all.length);
      await server.release();
      await endAll(all, names);
=======
      await finish(all);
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
      await finish([]);
>>>>>>> origin/main
    },
    comeBack,
    pass: async (ms) => {
      for (let left = ms; left > 0; left -= secondMs) {
        await tabs.pass(Math.min(left, secondMs));
        await server.pass(Math.min(left, secondMs));
      }

      await finish([]);
    },
    untilSnapshot: async () => {
      const late = AbortSignal.timeout(snapshotLimitMs);

      while (!hasSnapshot(join(folder, "lab.db"))) {
        if (late.aborted) {
          throw new Error(`no snapshot was checked in ${snapshotLimitMs / 1000} seconds`);
        }

        await sleep(10);
      }

      await finish([]);
    },
  };

  async function rest(limitMs: number): Promise<void> {
    if (!server.isRunning()) {
      return;
    }

    await runOut(limitMs, [
      {
        next: async () => {
          await settle();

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
      objects: tabs.all.map(({ client }) => [...client.picture().objects.values()].length),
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

        const difference = compare(
          expected,
          [...objects.values()].toSorted((one, other) => inByteOrder(one.id, other.id)),
        );

        if (difference !== undefined) {
          return difference;
        }
      }

      return misplaced;
    },
    checkFile: async () => {
      await server.stop();

      const entries = readLog(join(folder, "lab.db"));
      const got = entries.map(({ position, entry }) => describe(position, entry));
      const right = edits.map(({ name, author }, index) => nameEntry(index + 1, name, author));
      const length = Math.max(got.length, right.length);
      const wrong = Array.from({ length }).findIndex((_, index) => got[index] !== right[index]);

      return wrong === -1
        ? compare(
            expected,
            await readCanvas(
              module,
              entries.map(({ entry }) => entry),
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
