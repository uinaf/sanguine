import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { ask, openCore } from "@sanguine.build/core";
import { type CanvasObject, type Change, decodeEntry, StateCopy } from "@sanguine.build/proto/v1";
import { array, instance, object, parse } from "valibot";

import { type CoreWork, watchCores } from "./allocations.ts";
import { apply, type Canvas, compare, type Difference, fromObjects } from "./canvas.ts";
import { readLoad, settleMemory } from "./load.ts";
import type { Inside, Load } from "./orders.ts";
import { newServer } from "./server.ts";
import { countSyncs } from "./syncs.ts";
import { newTabs, type Tab, type Traffic } from "./tabs.ts";

const secondMs = 1000;
const Rows = array(object({ entry: instance(Uint8Array) }));

export type Work = { traffic: Traffic; syncs: number; server: Inside; tabs: CoreWork };

/** What a workload can do. It never sees a count. */
export type World = {
  readonly startServer: () => Promise<void>;
  readonly stopServer: () => Promise<void>;
  readonly openTab: () => Promise<Tab>;
  /** Ends when the edit is saved and every tab has it. */
  readonly change: (tab: Tab, changes: ReadonlyArray<Change>) => Promise<void>;
  readonly comeBack: () => Promise<void>;
  readonly pass: (ms: number) => Promise<void>;
};

export type Watched = {
  readonly world: World;
  readonly look: () => Promise<Work>;
  /** Gives the garbage of both processes back. Then it says what each used so far. */
  readonly settle: () => Promise<{ server: Load; tabs: Load }>;
  readonly checkTabs: () => Difference | undefined;
  /** Stops the server and reads its file. */
  readonly checkFile: () => Promise<Difference | undefined>;
  readonly close: () => Promise<void>;
};

const coreFile = join(import.meta.dirname, "../../blood/dist/core.wasm");
const tabCores = watchCores();
const module = await WebAssembly.compile(await readFile(coreFile));

async function readCanvas(entries: Array<Uint8Array>): Promise<Canvas> {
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
      return fromObjects(found);
    }
  }
}

function nameOf(bytes: Uint8Array): string {
  const entry = decodeEntry(bytes);

  return entry.ok ? `${entry.value.clientId}/${entry.value.editNumber}` : "an unreadable entry";
}

export async function openWorld(): Promise<Watched> {
  tabCores.forget();

  const folder = await mkdtemp(join(tmpdir(), "sanguine-bench-"));
  const syncs = await countSyncs(folder);
  const server = await newServer(folder, syncs);
  const tabs = newTabs(server.port, module);
  const expected: Canvas = new Map();
  const edits: Array<string> = [];

  const world: World = {
    startServer: server.start,
    stopServer: async () => {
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

      edits.push(`${tab.clientId()}/${edit}`);
      await tabs.until(() => tab.client.edit(edit)?.state === "saved", `saving edit ${edit}`);
      await tabs.settle();
    },
    comeBack: async () => {
      await tabs.comeBack();
      await tabs.settle();
    },
    pass: async (ms) => {
      for (let passed = 0; passed < ms; passed += secondMs) {
        tabs.pass(secondMs);
        await server.pass(secondMs);
      }

      await tabs.settle();
    },
  };

  return {
    world,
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
      for (const { client } of tabs.all) {
        const { objects, open } = client.picture();

        const difference =
          open.length === 0
            ? compare(expected, fromObjects(objects))
            : { expected: "no open edit", got: `${open.length} open edits` };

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
          : compare(expected, await readCanvas(entries));
      } finally {
        database.close();
      }
    },
    close: async () => {
      tabs.close();
      server.kill();
      await rm(folder, { recursive: true, force: true });
    },
  };
}
