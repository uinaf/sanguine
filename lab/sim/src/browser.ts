import { AsyncLocalStorage } from "node:async_hooks";

import type { Device, Kept } from "@sanguine.build/client";
import type { ClosedTabs } from "@sanguine.build/client/page";
import { IDBFactory } from "fake-indexeddb";

import { newOpener } from "../../../packages/client/src/browser/device.ts";

/** What each tab of one browser left on the device, by the name of the tab. */
export type Records = ReadonlyMap<string, Kept>;

export type Opened = {
  readonly name: string;
  readonly device: Device;
  readonly closedTabs: ClosedTabs;
};

/** What one person's browser keeps when pages come and go. It has one page at a time. */
export type Browser = {
  /** A page opens and gets its record. The one before it is gone. */
  readonly open: () => Promise<Opened>;
  /** The page is gone. `forGood`: the tab too, so the next page is in a new tab. */
  readonly close: (forGood: boolean) => void;
  /** The device has these records and nothing else. The tab stays. */
  readonly goBack: (records: Records) => Promise<void>;
};

const nameOfTab = (count: number): string => `tab-${String(count).padStart(4, "0")}`;

const hasWork = ({ edits, unseen }: Kept): boolean => edits.length + unseen.length > 0;

export function memoryBrowser(): Browser {
  const held = new Set<string>();
  let records = new Map<string, Kept>();
  let session: string | undefined;
  let count = 0;

  const deviceOf = (name: string): Device => ({
    load: async () => structuredClone(records.get(name)),
    keep: async (next, closed) => {
      records.set(name, structuredClone(next));

      if (closed?.kept !== undefined) {
        records.set(closed.name, structuredClone(closed.kept));
      } else if (closed !== undefined) {
        records.delete(closed.name);
      }
    },
  });

  const isFree = (name: string): boolean => !held.has(name);

  return {
    open: async () => {
      const name = (session ??= nameOfTab((count += 1)));

      held.clear();
      held.add(name);

      return {
        ...{ name, device: deviceOf(name) },
        closedTabs: {
          areWaiting: async (person) =>
            [...records].some(
              ([each, kept]) =>
                isFree(each) && hasWork(kept) && (person === undefined || kept.person === person),
            ),
          take: async (person) => {
            const next = [...records]
              .toSorted(([one], [other]) => (one < other ? -1 : 1))
              .find(
                ([each, kept]) => isFree(each) && (kept.person === person || !hasWork(kept)),
              )?.[0];

            if (next === undefined) {
              return undefined;
            }

            held.add(next);

            return {
              name: next,
              device: deviceOf(next),
              free: async () => {
                held.delete(next);
              },
            };
          },
          free: async (written) => {
            await written;
            held.clear();
          },
        },
      };
    },
    close: (forGood) => {
      held.clear();
      session = forGood ? undefined : session;
    },
    goBack: async (copy) => {
      records = new Map(structuredClone(copy));
    },
  };
}

type Locks = {
  readonly request: <T>(
    name: string,
    how: LockOptions,
    act: (lock: Lock | null) => T | Promise<T>,
  ) => Promise<T>;
  readonly query: () => Promise<{ readonly held: ReadonlyArray<{ readonly name: string }> }>;
};

type Globals = {
  readonly indexedDB: IDBFactory;
  readonly sessionStorage: Pick<Storage, "getItem" | "setItem" | "removeItem" | "clear">;
  readonly navigator: { readonly locks: Locks };
  readonly crypto: { readonly randomUUID: () => string };
  readonly performance: { readonly getEntriesByType: () => ReadonlyArray<{ type: string }> };
};

const running = new AsyncLocalStorage<Globals>();

for (const name of ["indexedDB", "sessionStorage", "navigator", "crypto", "performance"] as const) {
  const usual = Object.getOwnPropertyDescriptor(globalThis, name);

  Object.defineProperty(globalThis, name, {
    configurable: true,
    get: () => {
      const outside: unknown = usual?.get === undefined ? usual?.value : usual.get.call(globalThis);

      return running.getStore()?.[name] ?? outside;
    },
  });
}

const tabKey = "sanguine sim";

const raise = (problem: Error): void => {
  throw problem;
};

function newSession(tab?: string): Globals["sessionStorage"] {
  const items = new Map<string, string>(tab === undefined ? [] : [[tabKey, tab]]);

  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
    removeItem: (key) => {
      items.delete(key);
    },
    clear: () => {
      items.clear();
    },
  };
}

function newLocks(): Locks {
  const held = new Set<string>();

  return {
    request: async (name, _, act) => {
      if (held.has(name)) {
        return await act(null);
      }

      held.add(name);

      try {
        return await act({ name, mode: "exclusive" });
      } finally {
        held.delete(name);
      }
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
}

/** The device that a page ships with, with an IndexedDB, a session and locks of this person. */
export function shippedBrowser(): Browser {
  let [indexedDB, sessionStorage] = [new IDBFactory(), newSession()];
  let count = 0;

  const crypto = { randomUUID: () => nameOfTab((count += 1)) };
  const performance = { getEntriesByType: () => [{ type: "reload" }] };

  async function openAs(session: Globals["sessionStorage"]): Promise<Opened> {
    const navigator = { locks: newLocks() };
    const globals = { indexedDB, sessionStorage: session, navigator, crypto, performance };
    const run = <T>(act: () => Promise<T>): Promise<T> => running.run(globals, act);
    const { device, closedTabs } = await run(() => newOpener()("sim", raise));

    const inside = (each: Device): Device => ({
      load: () => run(each.load),
      keep: (kept, closed) => run(() => each.keep(kept, closed)),
    });

    return {
      ...{ name: session.getItem(tabKey) ?? "", device: inside(device) },
      closedTabs: {
        areWaiting: (person) => run(() => closedTabs.areWaiting(person)),
        free: (written) => run(() => closedTabs.free(written)),
        take: async (person) => {
          const closed = await run(() => closedTabs.take(person));

          return (
            closed && {
              name: closed.name,
              device: inside(closed.device),
              free: () => run(closed.free),
            }
          );
        },
      },
    };
  }

  return {
    open: () => openAs(sessionStorage),
    close: (forGood) => {
      sessionStorage = forGood ? newSession() : sessionStorage;
    },
    goBack: async (records) => {
      indexedDB = new IDBFactory();

      for (const [name, kept] of records) {
        await (await openAs(newSession(name))).device.keep(kept);
      }
    },
  };
}
