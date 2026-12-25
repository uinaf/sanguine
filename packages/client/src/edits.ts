import {
  type AnyCanvas,
  type Change,
  type OneOrMore,
  type ReadableChange,
  readChange,
  type ResultsOf,
  type StoredValue,
  writeChanges,
} from "@sanguine.build/core/define";
import type { Change as SavedChange } from "@sanguine.build/proto/v1";

import type { EditResult } from "./canvas.ts";
import { type Client, type Item, personOf, type Picture, type Work } from "./client.ts";
import { type End, invalid, notLoaded, readEnd, type Refusal, runIsOver, tooMany } from "./ends.ts";
import type { Seen } from "./seen.ts";
import { hasRoomFor, isFull, sizesIn, weigh } from "./weight.ts";

/** What was asked for. An undo and a stop of a run come with #46. */
export type UnsavedWork = {
  readonly kind: "changes";
  readonly changes: ReadonlyArray<ReadableChange>;
};

/** Work that ended without being saved, until a person drops it or sends it again. */
export type Unsaved = End & {
  readonly id: string;
  readonly work: UnsavedWork;
  /** It is still there after the page was closed. */
  readonly isOnDevice: boolean;
};

type Node = { readonly id: string; readonly type: string };

type Parts = {
  readonly canvas: AnyCanvas;
  readonly client: Pick<Client, "add" | "seen" | "confirmed" | "history"> & {
    readonly picture: () => Picture;
  };
  readonly find: (id: string) => Node | undefined;
  readonly report: (problem: Error) => void;
  readonly announce: () => void;
};

type Asked = Extract<Work, { kind: "changes" }>;

type Run = { readonly run: number; readonly runOf: string; readonly seen: Seen };

type Untaken = {
  readonly id: string;
  readonly end: End;
  readonly work: UnsavedWork;
  readonly changes: ReadonlyArray<SavedChange>;
  readonly bytes: number;
};

const isStored = (value: StoredValue | undefined): value is StoredValue =>
  value === null ||
  (value !== undefined && [true, false, Number(value), String(value)].includes(value));

function givenIn(change: Change): object {
  switch (change.kind) {
    case "create":
    case "update":
      return change.fields;
    case "move":
      return change.to;
    case "remove":
      return {};
  }
}

const readAsked = (change: Change): ReadableChange => ({
  kind: change.kind === "move" ? "update" : change.kind,
  node: change.kind === "create" ? "" : change.node,
  type: change.type,
  fields: Object.fromEntries(
    Object.entries(givenIn(change)).filter((entry: [string, StoredValue | undefined]) =>
      isStored(entry[1]),
    ),
  ),
});

function idOf({ kind }: SavedChange): string {
  switch (kind.case) {
    case "create":
    case "setField":
    case "delete":
      return kind.value.objectId;
    case "unknown":
      return "";
  }
}

const idsOf = (changes: ReadonlyArray<SavedChange>): Array<string> => [
  ...new Set(changes.map(idOf)),
];

const askedIn = ({ work }: Item): Asked | undefined => (work.kind === "changes" ? work : undefined);

const newId = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const isOneOf = <Changes extends OneOrMore<Change>>(
  changes: ReadonlyArray<Change>,
  nodes: ReadonlyArray<Node | null>,
): nodes is ReadonlyArray<Node | null> & ResultsOf<Changes> =>
  nodes.length === changes.length &&
  nodes.every((node, at) => node === null || node.type === changes[at]?.type);

const turnAway = ({ code, message, next }: Refusal): EditResult<never> => ({
  ...{ status: "refused", id: null, code, message, next },
});

const answer = (id: string, { message, next, ...how }: End): EditResult<never> =>
  how.status === "refused"
    ? { status: "refused", id, code: how.code, message, next }
    : { status: "undecided", id, message, next };

function watched<T>(answered: Promise<T>): Promise<T> {
  answered.catch(() => {});

  return answered;
}

/** Turns what an app asks for into work of the client, and each end of that work into an answer. */
export function newEdits({ canvas, client, find, report, announce }: Parts) {
  const waiting = new Map<string, (item: Item | undefined) => void>();
  const leaving = new Set<string>();
  const works = new WeakMap<ReadonlyArray<SavedChange>, { types: string; work: UnsavedWork }>();
  let untaken: ReadonlyArray<Untaken> = [];
  let known: ReadonlyArray<Unsaved> = [];
  let lastId = 0;
  let adding = 0;
  let isClosed = false;
  let person: string | undefined;

  const held = (): Array<number> => [
    ...sizesIn(client.picture().list),
    ...untaken.map(({ bytes }) => bytes),
  ];

  function putAside(end: Refusal, work: UnsavedWork, changes: ReadonlyArray<SavedChange>) {
    const bytes = new TextEncoder().encode(JSON.stringify(work.changes)).length;

    if (!hasRoomFor(held(), [bytes])) {
      return turnAway(end);
    }

    const id = `here/${(lastId += 1)}`;

    untaken = [...untaken, { id, end, work, changes, bytes }];
    announce();

    return answer(id, end);
  }

  function letGo(): void {
    for (const resolve of waiting.values()) {
      resolve(undefined);
    }

    waiting.clear();
  }

  function noticePerson(): void {
    const { you } = client.picture();
    const now = you && personOf(you);

    if (person !== undefined && person !== now) {
      untaken = [];
      letGo();
    }

    person = now;
  }

  function look(): void {
    noticePerson();

    for (const item of client.picture().list) {
      const { key, state } = item;

      const isWithoutEntry =
        state === "saved" && item.position === undefined && item.work.kind !== "changes";

      if (state === "waiting" || isWithoutEntry) {
        continue;
      }

      waiting.get(key)?.(item);
      waiting.delete(key);

      if (state === "saved" && item.position !== undefined && adding === 0 && !leaving.has(key)) {
        leaving.add(key);
        client
          .seen(key)
          .catch(report)
          .finally(() => {
            leaving.delete(key);
          });
      }
    }
  }

  function readWork(changes: ReadonlyArray<SavedChange>): UnsavedWork {
    const created = new Map(
      changes.flatMap(({ kind }) =>
        kind.case === "create" ? [[kind.value.objectId, kind.value.type] as const] : [],
      ),
    );

    const { objects } = client.picture();
    const types = changes.map(idOf).map((id) => created.get(id) ?? objects.get(id)?.type);
    const before = works.get(changes);

    if (before?.types === types.join("\0")) {
      return before.work;
    }

    const work: UnsavedWork = {
      kind: "changes",
      changes: changes.map((change, at) => readChange(canvas, change, types[at])),
    };

    works.set(changes, { types: types.join("\0"), work });

    return work;
  }

  async function settle(
    work: Work,
    { replaces, runOf }: { readonly replaces?: string | undefined; readonly runOf?: string } = {},
  ): Promise<{ readonly key: string; readonly item: Item | undefined }> {
    let key = "";

    adding += 1;

    try {
      key = await client.add(work, replaces, runOf);
    } catch (error) {
      const item = client.picture().list.find((each) => each.work === work);

      if (item === undefined || readEnd(item) === undefined) {
        throw error;
      }

      report(new Error("an edit was not kept", { cause: error }));

      return { key: item.key, item };
    } finally {
      adding -= 1;
    }

    const item = await new Promise<Item | undefined>((resolve) => {
      if (isClosed) {
        resolve(undefined);
      } else {
        waiting.set(key, resolve);
        look();
      }
    });

    return { key, item };
  }

  async function send(
    { changes, ...rest }: Asked,
    how: Parameters<typeof settle>[1] = {},
  ): Promise<EditResult<ReadonlyArray<string>>> {
    const { key, item } = await settle({ ...rest, changes }, how);
    const end = item && readEnd(item);

    if (end !== undefined) {
      return answer(key, end);
    }

    return item === undefined
      ? {
          ...{ status: "undecided", id: key },
          message: "The canvas was closed before the server answered.",
          next: "Open the canvas again. The change goes out by itself, if this device still has it.",
        }
      : { status: "saved", nodes: idsOf(changes) };
  }

  async function save<Changes extends OneOrMore<Change>>(
    changes: Changes,
    agent?: Run,
  ): Promise<EditResult<ResultsOf<Changes>>> {
    if (isClosed) {
      throw new Error("the canvas is closed");
    }

    const list: ReadonlyArray<Change> = "kind" in changes ? [changes] : changes;
    const written = writeChanges(canvas, list, newId);

    if (written.tag === "invalid") {
      return putAside(
        invalid(written.message),
        { kind: "changes", changes: list.map(readAsked) },
        [],
      );
    }

    if (client.picture().you === undefined) {
      return putAside(notLoaded, readWork(written.changes), written.changes);
    }

    const work: Asked =
      agent === undefined
        ? { kind: "changes", changes: written.changes }
        : {
            ...{ kind: "changes", changes: agent.seen.sign(written.changes) },
            ...{ run: agent.run, seenIn: agent.runOf },
          };

    if (!hasRoomFor(held(), [weigh(work)])) {
      return turnAway(tooMany);
    }

    let ended: Awaited<ReturnType<typeof send>>;

    try {
      ended = await send(work, agent && { runOf: agent.runOf });
    } catch (error) {
      if (Error.isError(error) && error.name === "RunIsOver") {
        return turnAway(runIsOver);
      }

      throw error;
    }

    if (ended.status !== "saved") {
      return ended;
    }

    const nodes = written.ids.map((id) => find(id) ?? null);

    if (!isOneOf<Changes>(list, nodes)) {
      throw new Error("the canvas has another type of node under an id of this edit");
    }

    for (const node of nodes) {
      if (node !== null) {
        agent?.seen.one(node.id, client.confirmed().position);
      }
    }

    return { status: "saved", nodes };
  }

  async function repeat(id: string): Promise<EditResult<ReadonlyArray<Node | null>>> {
    if (isClosed) {
      throw new Error("the canvas is closed");
    }

    const own = untaken.find((each) => each.id === id);
    const item = client.picture().list.find(({ key }) => key === id);
    const end = own?.end ?? (item && readEnd(item));

    const work: Asked | undefined =
      own === undefined ? item && askedIn(item) : { kind: "changes", changes: own.changes };

    if (end === undefined || work === undefined) {
      throw new Error(`there is no unsaved work ${id}`);
    }

    if (!end.canSendAgain) {
      return answer(id, end);
    }

    if (client.picture().you === undefined) {
      return answer(id, notLoaded);
    }

    untaken = untaken.filter((each) => each !== own);

    const replaces = own === undefined ? id : undefined;

    try {
      const ended = await send(
        work,
        work.run === undefined ? { replaces } : { replaces, runOf: client.history() },
      );

      return ended.status === "saved"
        ? { status: "saved", nodes: ended.nodes.map((each) => find(each) ?? null) }
        : ended;
    } catch (error) {
      if (Error.isError(error) && error.name === "RunIsOver") {
        return answer(id, runIsOver);
      }

      throw error;
    }
  }

  function readUnsaved(): ReadonlyArray<Unsaved> {
    const ofClient = client.picture().list.flatMap((item): Array<Unsaved> => {
      const end = readEnd(item);
      const asked = askedIn(item);

      return end === undefined || asked === undefined
        ? []
        : [
            {
              ...end,
              id: item.key,
              work: readWork(asked.changes),
              isOnDevice: !item.key.startsWith("new/"),
            },
          ];
    });

    const ofPage = untaken.map(({ id, end, work }) => ({ ...end, id, work, isOnDevice: false }));
    const before = new Map(known.map((each) => [each.id, each]));

    const now = [...ofClient, ...ofPage].map((each) => {
      const old = before.get(each.id);

      return old?.code === each.code && old.message === each.message && old.work === each.work
        ? old
        : each;
    });

    if (now.length !== known.length || now.some((each, at) => each !== known[at])) {
      known = now;
    }

    return known;
  }

  async function request(work: Exclude<Work, Asked>, runOf?: string): Promise<number> {
    const { item } = await settle(work, runOf === undefined ? {} : { runOf });
    const end = item && readEnd(item);

    if (item?.state !== "saved" || item.position === undefined) {
      throw new Error(end === undefined ? "the canvas was closed" : `${end.message} ${end.next}`);
    }

    return item.position;
  }

  return {
    edit: <Changes extends OneOrMore<Change>>(changes: Changes) => watched(save(changes)),
    editIn:
      (agent: Run) =>
      <Changes extends OneOrMore<Change>>(changes: Changes) =>
        watched(save(changes, agent)),
    request: (work: Exclude<Work, Asked>, runOf?: string) => watched(request(work, runOf)),
    unsaved: readUnsaved,
    drop: async (id: string): Promise<void> => {
      if (untaken.some((each) => each.id === id)) {
        untaken = untaken.filter((each) => each.id !== id);
        announce();
      } else {
        await client.seen(id);
      }
    },
    sendAgain: (id: string) => watched(repeat(id)),
    look,
    isFull: (): boolean => isFull(held()),
    close: (): void => {
      isClosed = true;
      letGo();
    },
  };
}
