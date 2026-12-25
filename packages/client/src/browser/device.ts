import { decodeEdit, type Edit, encodeEdit } from "@sanguine.build/proto/v1";
import {
  array,
  type InferOutput,
  instance,
  is,
  literal,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
  union,
  variant,
} from "valibot";

import type { Device, Kept } from "../client.ts";
import type { ClosedTabs } from "../page.ts";
import { answerMs, reloadMs } from "./budget.ts";

const Stored = object({
  clientId: string(),
  historyId: string(),
  nextNumber: number(),
  edits: array(object({ edit: instance(Uint8Array), state: picklist(["open", "sent", "saved"]) })),
  unseen: array(
    object({
      edit: instance(Uint8Array),
      how: variant("state", [
        object({ state: literal("refused"), reason: union([literal("not sent"), number()]) }),
        object({ state: literal("unknown") }),
        object({ state: literal("left") }),
      ]),
      historyId: optional(string(), ""),
    }),
  ),
});

type Stored = InferOutput<typeof Stored>;

function toBytes(edit: Edit): Uint8Array<ArrayBuffer> {
  const encoded = encodeEdit(edit);

  if (!encoded.ok) {
    throw new Error(`an edit cannot be kept: ${encoded.refusal.field}`);
  }

  return new Uint8Array(encoded.bytes);
}

function toEdit(bytes: Uint8Array): Edit {
  const decoded = decodeEdit(bytes);

  if (!decoded.ok) {
    throw new Error(`a kept edit cannot be read: ${decoded.refusal.reason}`);
  }

  return decoded.value;
}

const write = ({ edits, unseen, ...rest }: Kept): Stored => ({
  ...rest,
  edits: edits.map(({ edit, state }) => ({ edit: toBytes(edit), state })),
  unseen: unseen.map(({ edit, ...end }) => ({ edit: toBytes(edit), ...end })),
});

const read = ({ edits, unseen, ...rest }: Stored): Kept => ({
  ...rest,
  edits: edits.map(({ edit, state }) => ({ edit: toEdit(edit), state })),
  unseen: unseen.map(({ edit, ...end }) => ({ edit: toEdit(edit), ...end })),
});

const lockOf = (name: string): string => `sanguine tab ${name}`;

const answerOf = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    setTimeout(() => {
      reject(new Error("the device takes too long to answer"));
    }, answerMs);
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(new Error("the device does not answer", { cause: request.error }));
    });
  });

function openStore(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, 1);

  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore("tabs");
  });

  return answerOf(request);
}

const reading = (store: IDBDatabase): IDBObjectStore =>
  store.transaction("tabs", "readonly").objectStore("tabs");

type Free = () => Promise<void>;

async function hold(name: string, how: LockOptions): Promise<Free | undefined> {
  const [answer, over] = [Promise.withResolvers<boolean>(), Promise.withResolvers<void>()];

  const asked = navigator.locks
    .request(lockOf(name), how, (lock) => {
      answer.resolve(lock !== null);

      return lock === null ? undefined : over.promise;
    })
    .catch(() => {
      answer.resolve(false);
    });

  if (!(await answer.promise)) {
    return undefined;
  }

  return async () => {
    over.resolve();
    await asked;
  };
}

const deviceOf = (store: IDBDatabase, name: string): Device => ({
  load: async () => {
    const record = parse(optional(Stored), await answerOf(reading(store).get(name)));

    return record && read(record);
  },
  keep: (kept, closed) =>
    new Promise((resolve, reject) => {
      const writing = store.transaction("tabs", "readwrite", { durability: "strict" });
      const tabs = writing.objectStore("tabs");

      writing.addEventListener("complete", () => {
        resolve();
      });
      writing.addEventListener("abort", () => {
        reject(new Error("the device did not keep the record", { cause: writing.error }));
      });
      tabs.put(write(kept), name);

      if (closed?.kept !== undefined) {
        tabs.put(write(closed.kept), closed.name);
      } else if (closed !== undefined) {
        tabs.delete(closed.name);
      }
    }),
});

const namesIn = async (store: IDBDatabase): Promise<Array<string>> =>
  parse(array(string()), await answerOf(reading(store).getAllKeys()));

type Own = { readonly name: string; readonly free: Free };

async function claimOwn(key: string, wasOpen: boolean): Promise<Own> {
  const last = sessionStorage.getItem(key);
  const [navigation] = performance.getEntriesByType("navigation");
  const isAgain = wasOpen || is(object({ type: literal("reload") }), navigation);

  if (last !== null && isAgain) {
    const free = await hold(last, { signal: AbortSignal.timeout(reloadMs) });

    if (free !== undefined) {
      return { name: last, free };
    }
  }

  const name = crypto.randomUUID();
  const free = await hold(name, {});

  if (free === undefined) {
    throw new Error("this page cannot hold its record alone");
  }

  sessionStorage.setItem(key, name);

  return { name, free };
}

class DeviceUnavailable extends Error {
  override readonly name = "DeviceUnavailable";
}

const inTime = (work: Promise<void>): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error("the canvas takes too long to close"));
    }, answerMs);

    void work.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });

export type Opened = { readonly device: Device; readonly closedTabs: ClosedTabs };

type Here = { closing: Promise<void> | undefined; isOver: boolean };

/**
 * Opens the records of one page. A record does not name its canvas, so each canvas has a database of
 * its own.
 */
export function newOpener(): (id: string) => Promise<Opened> {
  const open = new Map<string, Here>();
  const wereOpen = new Set<string>();

  function leave(id: string, here: Here): void {
    if (open.get(id) === here) {
      open.delete(id);
    }
  }

  async function openRecords(id: string, here: Here, before: Here | undefined): Promise<Opened> {
    const place = `sanguine ${id}`;

    await inTime(before?.closing ?? Promise.resolve());

    const store = await openStore(place);
    const own = await claimOwn(place, wereOpen.has(id));
    const held = [own.free];
    const writes = new Set<Promise<void>>();

    wereOpen.add(id);

    const guarded = ({ load, keep }: Device): Device => ({
      load,
      keep: async (...record) => {
        if (here.isOver) {
          throw new Error("the canvas is closed");
        }

        const write = keep(...record);

        writes.add(write);

        try {
          await write;
        } finally {
          writes.delete(write);
        }
      },
    });

    async function freeAll(written: Promise<void>): Promise<void> {
      await Promise.allSettled([written]);
      here.isOver = true;
      await Promise.allSettled(writes);
      await Promise.all(held.map((free) => free()));
      store.close();
      leave(id, here);
    }

    return {
      device: guarded(deviceOf(store, own.name)),
      closedTabs: {
        areWaiting: async () => {
          const { held: locks = [] } = await navigator.locks.query();
          const taken = new Set(locks.map(({ name }) => name));

          const closed = (await namesIn(store)).filter((name) => !taken.has(lockOf(name)));
          const records = await Promise.all(closed.map((name) => deviceOf(store, name).load()));

          return records.some(
            (kept) => kept !== undefined && kept.edits.length + kept.unseen.length > 0,
          );
        },
        take: async () => {
          for (const name of await namesIn(store)) {
            const free = await hold(name, { ifAvailable: true });

            if (free !== undefined) {
              held.push(free);

              return { name, device: guarded(deviceOf(store, name)) };
            }
          }

          return undefined;
        },
        free: (written) => (here.closing ??= freeAll(written)),
      },
    };
  }

  return async (id) => {
    const before = open.get(id);
    const here: Here = { closing: undefined, isOver: false };

    if (before !== undefined && before.closing === undefined) {
      throw new Error(
        `This page has the canvas ${id} open already. Use that one, or close it first.`,
      );
    }

    open.set(id, here);

    try {
      return await openRecords(id, here, before);
    } catch (cause) {
      leave(id, here);
      throw new DeviceUnavailable("the browser does not let this page keep its work", { cause });
    }
  };
}
