import { decodeEdit, type Edit, encodeEdit } from "@sanguine.build/proto/v1";
import {
  array,
  boolean,
  fallback,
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

import { type Device, DeviceBlocked, isBlocked, type Kept } from "../client.ts";
import type { ClosedTab, ClosedTabs } from "../page.ts";
import { answerMs, reloadMs } from "./budget.ts";
import { type Leave, newDoor } from "./door.ts";

const State = picklist(["open", "sent", "saved"]);

const marks = { undoMeans: fallback(optional(number()), undefined) };

const Stored = object({
  id: optional(string(), ""),
  person: optional(string(), ""),
  clientId: string(),
  historyId: string(),
  nextNumber: number(),
  edits: array(object({ ...marks, edit: instance(Uint8Array), state: State })),
  unseen: array(
    object({
      ...marks,
      isUnknown: fallback(optional(boolean()), undefined),
      goesAfter: fallback(optional(boolean()), undefined),
      edit: instance(Uint8Array),
      how: variant("state", [
        object({ state: literal("refused"), reason: union([literal("not saved"), number()]) }),
        object({ state: literal("unknown") }),
        object({ state: literal("left") }),
        object({ state: literal("asked") }),
      ]),
      historyId: optional(string(), ""),
    }),
  ),
});

type Stored = InferOutput<typeof Stored>;

const Steps = object({ of: string(), states: array(State) });

type Steps = InferOutput<typeof Steps>;

const Both = object({ stored: optional(Stored), steps: optional(Steps) });

const stepsOf = (name: string): string => `steps of ${name}`;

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

const write = ({ edits, unseen, ...rest }: Kept, id: string): Stored => ({
  ...{ ...rest, id },
  edits: edits.map(({ edit, ...rest }) => ({ ...rest, edit: toBytes(edit) })),
  unseen: unseen.map(({ edit, ...end }) => ({ edit: toBytes(edit), ...end })),
});

const read = ({ id: _, edits, unseen, ...rest }: Stored): Kept => ({
  ...rest,
  edits: edits.map(({ edit, ...rest }) => ({ ...rest, edit: toEdit(edit) })),
  unseen: unseen.map(({ edit, ...end }) => ({ edit: toEdit(edit), ...end })),
});

function withSteps(stored: Stored, steps: Steps | undefined): Stored {
  if (steps === undefined || steps.of !== stored.id) {
    return stored;
  }

  if (steps.states.length !== stored.edits.length) {
    throw new KeptUnreadable("the steps of a kept record are those of another one");
  }

  return {
    ...stored,
    edits: stored.edits.map((each, index) => ({
      ...each,
      state: steps.states[index] ?? each.state,
    })),
  };
}

const areSame = (some: ReadonlyArray<unknown>, others: ReadonlyArray<unknown>): boolean =>
  some.length === others.length && some.every((each, index) => each === others[index]);

const differOnlyInSteps = (one: Kept, other: Kept): boolean =>
  one.edits.length > 0 &&
  one.person === other.person &&
  one.clientId === other.clientId &&
  one.historyId === other.historyId &&
  one.nextNumber === other.nextNumber &&
  areSame(one.unseen, other.unseen) &&
  areSame(
    one.edits.map(({ edit }) => edit),
    other.edits.map(({ edit }) => edit),
  );

const lockOf = (name: string): string => `sanguine tab ${name}`;

const answerOf = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    const settle = () => {
      clearTimeout(timer);
      request.removeEventListener("success", onSuccess);
      request.removeEventListener("error", onError);
    };

    const onSuccess = () => {
      settle();
      resolve(request.result);
    };

    const onError = () => {
      settle();
      reject(new Error("the device does not answer", { cause: request.error }));
    };

    const timer = setTimeout(() => {
      settle();
      reject(new DeviceBlocked("the device takes too long to answer"));
    }, answerMs);

    request.addEventListener("success", onSuccess);
    request.addEventListener("error", onError);
  });

function openStore(name: string): Promise<IDBDatabase> {
  const request = indexedDB.open(name, 1);

  request.addEventListener("upgradeneeded", () => {
    request.result.createObjectStore("tabs");
  });

  const opened = answerOf(request);

  opened.catch(() => {
    request.addEventListener("success", () => {
      request.result.close();
    });
  });

  return opened;
}

const reading = (store: IDBDatabase): IDBObjectStore =>
  store.transaction("tabs", "readonly").objectStore("tabs");

type Gate = { readonly isShut: () => boolean; readonly shut: () => void };

function newGate(store: IDBDatabase): Gate {
  let isShut = false;

  const open = () => {
    isShut = false;
  };

  return {
    isShut: () => isShut,
    shut: () => {
      if (isShut) {
        return;
      }

      const next = store.transaction("tabs", "readwrite");

      isShut = true;
      next.objectStore("tabs").count();
      next.addEventListener("complete", open);
      next.addEventListener("abort", open);
    },
  };
}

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

const Owner = fallback(object({ person: string() }), { person: "" });

type Left = {
  readonly id?: string;
  readonly kept: Kept | undefined;
  readonly person: string;
  readonly problem?: Error;
};

async function readLeft(store: IDBDatabase, name: string): Promise<Left> {
  const tabs = reading(store);

  const asked: [Promise<unknown>, Promise<unknown>] = [
    answerOf(tabs.get(name)),
    answerOf(tabs.get(stepsOf(name))),
  ];

  const [stored, noted] = await Promise.all(asked);

  const { person } = parse(Owner, stored);
  const record = safeParse(Both, { stored, steps: noted });

  if (!record.success) {
    const cause = new ValiError(record.issues);

    return {
      ...{ kept: undefined, person },
      problem: new KeptUnreadable("a kept record cannot be read", { cause }),
    };
  }

  try {
    return {
      ...(record.output.stored && { id: record.output.stored.id }),
      kept: record.output.stored && read(withSteps(record.output.stored, record.output.steps)),
      person,
    };
  } catch (error) {
    if (!Error.isError(error)) {
      throw error;
    }

    return { kept: undefined, person, problem: error };
  }
}

type Written = { id: string; kept?: Kept };

const deviceOf = (
  { store, gate }: { readonly store: IDBDatabase; readonly gate: Gate },
  name: string,
  written: Map<string, Written>,
): Device => ({
  load: async () => {
    const before = written.get(name);
    const { id = "", kept, problem } = await readLeft(store, name);

    if (problem !== undefined) {
      throw problem;
    }

    if (kept !== undefined && written.get(name) === before) {
      written.set(name, { id, kept });
    }

    return kept;
  },
  keep: (kept, closed) =>
    new Promise((resolve, reject) => {
      if (gate.isShut()) {
        throw new DeviceBlocked("another tab holds up the device");
      }

      const writing = store.transaction("tabs", "readwrite", { durability: "strict" });
      const tabs = writing.objectStore("tabs");
      const { id = "", kept: last } = written.get(name) ?? {};
      const areSteps = id !== "" && last !== undefined && differOnlyInSteps(last, kept);
      const mine: Written = { id: areSteps ? id : crypto.randomUUID() };

      written.set(name, mine);

      const forget = () => {
        if (last !== undefined) {
          Object.assign(mine, { id, kept: last });
        }
      };

      const timer = setTimeout(() => {
        writing.abort();
        forget();
        reject(new DeviceBlocked("another tab holds up the device"));
        gate.shut();
      }, answerMs);

      const stays = (request: IDBRequest) => {
        for (const end of ["success", "error"]) {
          request.addEventListener(end, () => {
            clearTimeout(timer);
          });
        }
      };

      writing.addEventListener("complete", () => {
        clearTimeout(timer);
        mine.kept = kept;
        resolve();
      });
      writing.addEventListener("abort", () => {
        clearTimeout(timer);
        forget();
        reject(new Error("the device did not keep the record", { cause: writing.error }));
      });

      if (areSteps) {
        stays(tabs.put({ of: id, states: kept.edits.map(({ state }) => state) }, stepsOf(name)));
      } else {
        stays(tabs.put(write(kept, mine.id), name));
        tabs.delete(stepsOf(name));
      }

      if (closed !== undefined) {
        written.delete(closed.name);
        tabs.delete(stepsOf(closed.name));
      }

      if (closed?.kept !== undefined) {
        tabs.put(write(closed.kept, crypto.randomUUID()), closed.name);
      } else if (closed !== undefined) {
        tabs.delete(closed.name);
      }
    }),
});

const namesIn = async (store: IDBDatabase): Promise<Array<string>> =>
  parse(array(string()), await answerOf(reading(store).getAllKeys())).filter(
    (key) => !key.startsWith(stepsOf("")),
  );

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

  return claimNew(key);
}

async function claimNew(key: string): Promise<Own> {
  const name = crypto.randomUUID();

  sessionStorage.setItem(key, name);

  const free = await hold(name, {});

  if (free === undefined) {
    throw new Error("this page cannot hold its record alone");
  }

  return { name, free };
}

const hasWork = ({ edits, unseen }: Kept): boolean => edits.length + unseen.length > 0;

class DeviceUnavailable extends Error {
  override readonly name = "DeviceUnavailable";
}

export type Opened = { readonly device: Device; readonly closedTabs: ClosedTabs };

/**
 * Opens the records of one page. A record does not name its canvas, so each canvas has a database of
 * its own.
 */
export function newOpener(): (id: string, report: (problem: Error) => void) => Promise<Opened> {
  const enter = newDoor();
  const wereOpen = new Set<string>();

  async function openRecords(
    id: string,
    leave: Leave,
    report: (problem: Error) => void,
  ): Promise<Opened> {
    const place = `sanguine ${id}`;
    const store = await openStore(place);
    const tabs = { store, gate: newGate(store) };

    let own = await claimOwn(place, wereOpen.has(id)).catch((error: unknown) => {
      store.close();
      throw error;
    });

    let isOver = false;
    let areHidden = false;
    const held = [own.free];
    const writes = new Set<Promise<void>>();
    const written = new Map<string, Written>();
    const withoutPerson = new Set<string>();
    let unreadableOf: ReadonlySet<string> = new Set();

    let lastLook: { readonly person?: string | undefined; readonly areWaiting: boolean } = {
      areWaiting: false,
    };

    wereOpen.add(id);

    function reportUnknown(name: string): void {
      if (!withoutPerson.has(name)) {
        withoutPerson.add(name);
        report(
          new Error(
            `the record "${name}" does not say whose work it is, so it stays on the device`,
          ),
        );
      }
    }

    async function startAnew(): Promise<void> {
      const last = own;

      own = await claimNew(place);
      held.push(own.free);
      await last.free();
    }

    async function loadOwn(): Promise<Kept | undefined> {
      try {
        return await deviceOf(tabs, own.name, written).load();
      } catch (error) {
        if (isBlocked(error)) {
          tabs.gate.shut();
        } else if (!Error.isError(error) || error.name !== "KeptUnreadable") {
          throw error;
        }

        report(error);
        await startAnew();

        return undefined;
      }
    }

    async function unlessBlocked<T>(read: () => Promise<T>, otherwise: () => T): Promise<T> {
      if (tabs.gate.isShut()) {
        areHidden = true;

        return otherwise();
      }

      try {
        const found = await read();

        areHidden = false;

        return found;
      } catch (error) {
        if (!isBlocked(error)) {
          throw error;
        }

        areHidden = true;
        tabs.gate.shut();
        report(error);

        return otherwise();
      }
    }

    const guarded = ({ load, keep }: Device): Device => ({
      load,
      keep: async (...record) => {
        if (isOver) {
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

    async function areWaiting(person?: string): Promise<boolean> {
      const { held: locks = [] } = await navigator.locks.query();
      const taken = new Set(locks.map(({ name }) => name));

      const closed = (await namesIn(store)).filter((name) => !taken.has(lockOf(name)));
      const unreadable = new Set<string>();
      let areOurs = false;

      for (const name of closed) {
        const left = await readLeft(store, name);
        const isWork = left.kept !== undefined && hasWork(left.kept);

        areOurs ||= isWork && (person === undefined || left.person === person);

        if (left.problem !== undefined) {
          unreadable.add(left.person);
        }

        if (left.person === "" && (isWork || left.problem !== undefined)) {
          reportUnknown(name);
        }
      }

      unreadableOf = unreadable;

      return areOurs;
    }

    async function take(person: string): Promise<ClosedTab | undefined> {
      for (const name of await namesIn(store)) {
        const free = await hold(name, { ifAvailable: true });

        if (free === undefined) {
          continue;
        }

        written.delete(name);

        const { kept } = await readLeft(store, name).catch(async (error: unknown) => {
          await free();
          throw error;
        });

        if (kept === undefined || (kept.person !== person && hasWork(kept))) {
          await free();
        } else {
          held.push(free);

          return { name, device: guarded(deviceOf(tabs, name, written)), free };
        }
      }

      return undefined;
    }

    async function freeAll(written: Promise<void>): Promise<void> {
      await Promise.allSettled([written]);
      isOver = true;
      await Promise.allSettled(writes);
      await Promise.all(held.map((free) => free()));
      store.close();
    }

    return {
      device: {
        ...guarded({
          load: loadOwn,
          keep: (...record) => deviceOf(tabs, own.name, written).keep(...record),
        }),
        startAnew,
      },
      closedTabs: {
        areWaiting: async (person) => {
          const areOurs = await unlessBlocked(
            () => areWaiting(person),
            () => lastLook.person === person && lastLook.areWaiting,
          );

          lastLook = { person, areWaiting: areOurs };

          return areOurs;
        },
        areUnreadable: (person) => unreadableOf.has(person),
        areHidden: () => areHidden,
        take: (person) =>
          unlessBlocked(
            () => take(person),
            () => undefined,
          ),
        free: (written) => leave(freeAll(written)),
      },
    };
  }

  return async (id, report) => {
    const leave = await enter(id);

    try {
      return await openRecords(id, leave, report);
    } catch (cause) {
      await leave(Promise.resolve());
      throw new DeviceUnavailable("the browser does not let this page keep its work", { cause });
    }
  };
}
