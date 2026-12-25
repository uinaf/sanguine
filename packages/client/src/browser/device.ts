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
  safeParse,
  string,
  union,
  ValiError,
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

class KeptUnreadable extends Error {
  override readonly name = "KeptUnreadable";
}

function toEdit(bytes: Uint8Array): Edit {
  const decoded = decodeEdit(bytes);

  if (!decoded.ok) {
    throw new KeptUnreadable(`a kept edit cannot be read: ${decoded.refusal.reason}`);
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

const holds = (name: string, how: LockOptions): Promise<boolean> =>
  new Promise((resolve) => {
    navigator.locks
      .request(lockOf(name), how, (lock) => {
        resolve(lock !== null);

        return lock === null ? undefined : new Promise(() => {});
      })
      .catch(() => {
        resolve(false);
      });
  });

const deviceOf = (store: IDBDatabase, name: string): Device => ({
  load: async () => {
    const record = safeParse(optional(Stored), await answerOf(reading(store).get(name)));

    if (!record.success) {
      throw new KeptUnreadable("a kept record cannot be read", {
        cause: new ValiError(record.issues),
      });
    }

    return record.output && read(record.output);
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

async function claimName(key: string): Promise<string> {
  const last = sessionStorage.getItem(key);
  const [navigation] = performance.getEntriesByType("navigation");
  const isAgain = is(object({ type: literal("reload") }), navigation);

  if (last !== null && isAgain && (await holds(last, { signal: AbortSignal.timeout(reloadMs) }))) {
    return last;
  }

  const name = crypto.randomUUID();

  if (!(await holds(name, {}))) {
    throw new Error("this page cannot hold its record alone");
  }

  sessionStorage.setItem(key, name);

  return name;
}

class DeviceUnavailable extends Error {
  override readonly name = "DeviceUnavailable";
}

async function openOwn(id: string): Promise<{ store: IDBDatabase; own: string }> {
  const place = `sanguine ${id}`;

  try {
    return { store: await openStore(place), own: await claimName(place) };
  } catch (cause) {
    throw new DeviceUnavailable("the browser does not let this page keep its work", { cause });
  }
}

/** A record does not name its canvas, so each canvas has a database of its own. */
export async function openDevice(
  id: string,
): Promise<{ readonly device: Device; readonly closedTabs: ClosedTabs }> {
  const { store, own } = await openOwn(id);

  return {
    device: deviceOf(store, own),
    closedTabs: {
      areWaiting: async () => {
        const { held = [] } = await navigator.locks.query();
        const open = new Set(held.map(({ name }) => name));

        const closed = (await namesIn(store)).filter((name) => !open.has(lockOf(name)));
        const records = await Promise.all(closed.map((name) => deviceOf(store, name).load()));

        return records.some(
          (kept) => kept !== undefined && kept.edits.length + kept.unseen.length > 0,
        );
      },
      take: async () => {
        for (const name of await namesIn(store)) {
          if (await holds(name, { ifAvailable: true })) {
            return { name, device: deviceOf(store, name) };
          }
        }

        return undefined;
      },
    },
  };
}
