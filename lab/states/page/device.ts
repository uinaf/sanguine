import { largestName } from "@sanguine.build/core/inside";
import { type Edit, encodeEdit, RefusalReason, RunEnd } from "@sanguine.build/proto/v1";
import { undoMeaning } from "../../../packages/client/src/meaning.ts";

import type { Setup } from "../src/shape.ts";

const ended = (request: IDBOpenDBRequest): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    request.addEventListener("success", () => {
      resolve(request.result);
    });
    request.addEventListener("error", () => {
      reject(new Error("the device does not answer", { cause: request.error }));
    });
  });

/** The browser gives no storage from now on. */
export function refuseDevice(): void {
  indexedDB.open = () => {
    throw new DOMException("the state wants no storage", "SecurityError");
  };
}

/** The browser takes so many more records, and nothing after them. */
export function fillDevice(more: number): void {
  const { prototype } = IDBObjectStore;
  const usual: unknown = Object.getOwnPropertyDescriptor(prototype, "put")?.value;
  let taken = 0;

  const full = new DOMException("the state wants a full device", "QuotaExceededError");

  const refuse = () => {
    throw full;
  };

  Object.defineProperty(prototype, "put", {
    get: () => {
      taken += 1;

      return taken > more ? refuse : usual;
    },
  });
}

/** Another transaction is in the store from now on and never ends, as in a tab that is frozen. */
export async function blockDevice(state: string): Promise<void> {
  for (const { name = "" } of await indexedDB.databases()) {
    if (name.startsWith(`sanguine ${state} `)) {
      const store = await ended(indexedDB.open(name));
      const tabs = store.transaction("tabs", "readwrite").objectStore("tabs");

      const stay = () => {
        tabs.count().addEventListener("success", stay);
      };

      stay();
    }
  }
}

/** Throws away what earlier visits of this state left. A tab that is still open keeps its own. */
export async function forgetVisits(state: string): Promise<void> {
  for (const { name = "" } of await indexedDB.databases()) {
    if (name.startsWith(`sanguine ${state} `)) {
      indexedDB.deleteDatabase(name);
    }
  }
}

type Left = NonNullable<Setup["closedTab"]>;

const run = 4;

const week20: Pick<Edit, "changes"> = {
  changes: [
    {
      seenUpTo: 0,
      kind: {
        case: "setField",
        value: {
          objectId: "card-1",
          field: { name: "week", value: { kind: { case: "whole", value: 20 } } },
        },
      },
    },
  ],
};

function recordOf(person: string, work: Pick<Edit, "changes" | "request">) {
  const edit = encodeEdit({
    ...{ clientId: "closed", number: 1, digest: new Uint8Array(32).fill(1), run: 0, countsIn: "" },
    ...largestName,
    ...work,
  });

  if (!edit.ok) {
    throw new Error(`the schema refuses the edit of the closed tab: ${edit.refusal.field}`);
  }

  return {
    ...{ id: "", person, clientId: "closed", historyId: "history", nextNumber: 2, unseen: [] },
    edits: [
      {
        edit: new Uint8Array(edit.bytes),
        state: "open",
        ...(work.request?.kind.case === "undoRun" && { undoMeans: undoMeaning }),
      },
    ],
  };
}

const records: Record<Left, () => object> = {
  unreadable: () => ({ person: "you", from: "a newer version" }),
  others: () => recordOf("somebody else", week20),
  change: () => recordOf("you", week20),
  missing: () => {
    const record = recordOf("you", week20);
    const how = { state: "refused", reason: RefusalReason.objectMissing };
    const unseen = record.edits.map(({ edit }) => ({ edit, how, historyId: record.historyId }));

    return { ...record, edits: [], unseen };
  },
  stop: () =>
    recordOf("you", {
      changes: [],
      request: { kind: { case: "endRun", value: { run, reason: RunEnd.stopped } } },
    }),
  undo: () =>
    recordOf("you", { changes: [], request: { kind: { case: "undoRun", value: { run } } } }),
};

/** Leaves the record of a closed tab on the device. */
export async function leaveBehind(id: string, what: Left): Promise<void> {
  const request = indexedDB.open(`sanguine ${id}`, 1);

  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore("tabs").put(records[what](), "a closed tab");
  });

  (await ended(request)).close();
}
