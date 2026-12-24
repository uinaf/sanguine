import type { Device, Kept } from "@sanguine.build/client";
import { decodeEdit, type Edit, encodeEdit } from "@sanguine.build/proto/v1";
import {
  array,
  type InferOutput,
  instance,
  number,
  object,
  optional,
  parse,
  picklist,
  string,
} from "valibot";

const reloadMs = 1000;

const Stored = object({
  clientId: string(),
  historyId: string(),
  nextNumber: number(),
  edits: array(object({ edit: instance(Uint8Array), state: picklist(["open", "sent", "saved"]) })),
  unresolved: array(
    object({ edit: instance(Uint8Array), state: picklist(["unknown", "not sent"]) }),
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

const write = ({ edits, unresolved, ...rest }: Kept): Stored => ({
  ...rest,
  edits: edits.map(({ edit, state }) => ({ edit: toBytes(edit), state })),
  unresolved: unresolved.map(({ edit, state }) => ({ edit: toBytes(edit), state })),
});

const read = ({ edits, unresolved, ...rest }: Stored): Kept => ({
  ...rest,
  edits: edits.map(({ edit, state }) => ({ edit: toEdit(edit), state })),
  unresolved: unresolved.map(({ edit, state }) => ({ edit: toEdit(edit), state })),
});

const answerOf = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(new Error("the device does not answer", { cause: request.error }));
    });
  });

function openStore(): Promise<IDBDatabase> {
  const request = indexedDB.open("sanguine", 1);

  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore("tabs");
  });

  return answerOf(request);
}

const put = (store: IDBDatabase, name: string, record: Stored): Promise<void> =>
  new Promise((resolve, reject) => {
    const writing = store.transaction("tabs", "readwrite", { durability: "strict" });

    writing.addEventListener("complete", () => {
      resolve();
    });
    writing.addEventListener("abort", () => {
      reject(new Error("the device did not keep the record", { cause: writing.error }));
    });
    writing.objectStore("tabs").put(record, name);
  });

const reading = (store: IDBDatabase): IDBObjectStore =>
  store.transaction("tabs", "readonly").objectStore("tabs");

const holds = (name: string, how: LockOptions): Promise<boolean> =>
  new Promise((resolve) => {
    navigator.locks
      .request(`sanguine tab ${name}`, how, (lock) => {
        resolve(lock !== null);

        return lock === null ? undefined : new Promise(() => {});
      })
      .catch(() => {
        resolve(false);
      });
  });

async function namesOf(store: IDBDatabase): Promise<Array<string>> {
  const names = parse(array(string()), await answerOf(reading(store).getAllKeys()));

  const tabs = await Promise.all(
    names.map(async (name) => {
      const { edits, unresolved } = parse(Stored, await answerOf(reading(store).get(name)));

      return { name, work: edits.length + unresolved.length };
    }),
  );

  return tabs.toSorted((one, other) => other.work - one.work).map(({ name }) => name);
}

async function claimName(store: IDBDatabase): Promise<string> {
  const last = sessionStorage.getItem("tab");

  if (last !== null && (await holds(last, { signal: AbortSignal.timeout(reloadMs) }))) {
    return last;
  }

  for (const name of await namesOf(store)) {
    if (await holds(name, { ifAvailable: true })) {
      return name;
    }
  }

  const name = crypto.randomUUID();

  await holds(name, {});

  return name;
}

/**
 * What a tab keeps, also after it closes. A new tab goes on as a closed one, with its client id and
 * its unsent edits. Only the tab that holds the lock may read or write the record (E1).
 */
export async function openDevice(): Promise<Device> {
  const store = await openStore();
  const name = await claimName(store);

  sessionStorage.setItem("tab", name);

  return {
    load: async () => {
      const record = parse(optional(Stored), await answerOf(reading(store).get(name)));

      return record && read(record);
    },
    keep: (kept) => put(store, name, write(kept)),
  };
}
