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
import { largestName } from "@sanguine.build/core/inside";
import { type Change as SavedChange, encodeEditContent } from "@sanguine.build/proto/v1";

import type { EditResult } from "./canvas.ts";
import { type Client, type Item, personOf, type Picture, runIn, type Work } from "./client.ts";
import { Drawing } from "./drawing/model.ts";
import { placeStrokes, strokeOrders } from "./drawing/order.ts";
import {
  type End,
  invalid,
  noConnection,
  noDevice,
  notLoaded,
  notLooked,
  noSuchRun,
  readEnd,
  readHeldBack,
  type Refusal,
  runIsOver,
  savingFirst,
  tooEarly,
  tooMany,
} from "./ends.ts";
import { type InitialName, initialId, isInitialWork, prepareWork } from "./initial.ts";
import { retryOrder } from "./needs.ts";
import type { PagePicture } from "./page.ts";
import type { Seen } from "./seen.ts";
import { hasRoomFor, isFull, sizesIn, weigh } from "./weight.ts";

/** What was asked for. */
export type UnsavedWork =
  | { readonly kind: "changes"; readonly changes: ReadonlyArray<ReadableChange> }
  | { readonly kind: "stop" | "undo"; readonly run: number };

type UnsavedChanges = Extract<UnsavedWork, { kind: "changes" }>;

export type WriteResult =
  | { readonly status: "saved" }
  | Exclude<EditResult<never>, { readonly status: "saved" }>;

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
  readonly lastOrder?: () => Uint8Array | undefined;
  readonly idsInOrder?: boolean;
  readonly client: Pick<
    Client,
    "add" | "seen" | "confirmed" | "history" | "announced" | "initialName"
  > & {
    readonly picture: () => Picture &
      Partial<Pick<PagePicture, "mayUndo" | "arriving" | "mayFindMore" | "isClosedTabUnreadable">>;
  };
  readonly find: (id: string) => Node | undefined;
  readonly report: (problem: Error) => void;
  readonly announce: () => void;
};

type Asked = Extract<Work, { kind: "changes" }>;

type Run = {
  readonly run: number;
  readonly runOf: string;
  readonly seen: Seen;
  readonly wasRestored: () => boolean;
};

type Meant = { readonly node: string; readonly type: string };

type Untaken = {
  readonly id: string;
  readonly end: End;
  readonly work: UnsavedChanges;
  readonly meant: ReadonlyArray<Meant>;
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
    case "move": {
      const { seen, to } = change;
      const x = "x" in to ? to.x : undefined;
      const y = "y" in to ? to.y : undefined;

      return x === undefined && y === undefined ? to : { ...to, x: x ?? seen.x, y: y ?? seen.y };
    }

    case "remove":
      return {};
  }
}

const meantBy = (changes: ReadonlyArray<Change>): Array<Meant> =>
  changes.flatMap((change) =>
    change.kind === "create" ? [] : [{ node: change.node, type: change.type }],
  );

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
    case "setPoint":
    case "setOrder":
    case "move":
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

type Request = Extract<Work, { target: number }>;

const requestIn = ({ work }: Item): UnsavedWork | undefined =>
  (work.kind === "end" || work.kind === "undo") && runIn(work) === undefined
    ? { kind: work.kind === "end" ? "stop" : "undo", run: work.target }
    : undefined;

const isSameWork = (one: UnsavedWork, other: UnsavedWork): boolean =>
  one === other || (one.kind !== "changes" && one.kind === other.kind && one.run === other.run);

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

const answer = (
  id: string,
  { message, next, canSendAgain: _, isChecking: _checking, ...how }: End,
): EditResult<never> =>
  how.status === "refused"
    ? { ...how, id, message, next }
    : { status: "undecided", id, message, next };

const refuseInitial = (): EditResult<never> =>
  turnAway({
    status: "refused",
    code: "unavailable",
    canSendAgain: false,
    message: "This page already has an initial edit.",
    next: "Wait for it to finish or check the unsaved changes.",
  });

const whyGone = {
  closed: {
    message: "The canvas was closed before the server answered.",
    next: "Open the canvas again. If this device still has the change, it goes out, or it is on the list of unsaved changes.",
  },
  "next person": {
    message: "Somebody else signed in before the server answered.",
    next: "The change waits on this device for the person who made it. When that person signs in here again, it goes out, or it is on the list of unsaved changes.",
  },
  dropped: {
    message: "This was dropped before the server answered.",
    next: "Look at the canvas.",
  },
};

type Gone = keyof typeof whyGone;

function watched<T>(answered: Promise<T>): Promise<T> {
  answered.catch(() => {});

  return answered;
}

type Settled = {
  readonly key: string;
  readonly item: Item | undefined;
  readonly gone?: Gone;
};

function again(work: Work, replaces: string | undefined) {
  return runIn(work) === undefined || work.kind === "start" || !work.countsIn
    ? { replaces }
    : { replaces, runOf: work.countsIn };
}

/** Turns what an app asks for into work of the client, and each end of that work into an answer. */
export function newEdits({ canvas, client, find, report, announce, lastOrder, idsInOrder }: Parts) {
  const waiting = new Map<string, Array<(end: Omit<Settled, "key">) => void>>();
  const leaving = new Set<string>();
  const works = new WeakMap<ReadonlyArray<SavedChange>, { types: string; work: UnsavedChanges }>();
  let untaken: ReadonlyArray<Untaken> = [];
  let known: ReadonlyArray<Unsaved> = [];
  let lastId = 0;
  let adding = 0;
  let isClosed = false;
  let firstHistory = "";
  let loadedHistory: string | undefined;
  let person: string | undefined;

  const isLoaded = (): boolean =>
    loadedHistory === client.history() || client.picture().connection === "live";

  const mustLoadFirst = (changes: ReadonlyArray<SavedChange>): boolean =>
    canvas === Drawing && !isLoaded() && changes.some(({ kind }) => kind.case === "create");

  const held = (aside = untaken): Array<number> => [
    ...sizesIn(client.picture().list),
    ...aside.map(({ bytes }) => bytes),
  ];

  function findWrongType(all: ReadonlyArray<Meant>): Refusal | undefined {
    const { objects } = client.picture();

    for (const meant of all) {
      const type = objects.get(meant.node)?.type;

      if (type !== undefined && type !== meant.type) {
        return invalid(`This change is for a ${meant.type} node, but the node is a ${type} node.`);
      }
    }

    return undefined;
  }

  function putAside(
    end: Refusal,
    work: UnsavedChanges,
    meant: ReadonlyArray<Meant>,
    changes: ReadonlyArray<SavedChange>,
  ) {
    const bytes = new TextEncoder().encode(JSON.stringify(work.changes)).length;

    if (!hasRoomFor(held(), [bytes])) {
      return turnAway(end);
    }

    const id = `here/${(lastId += 1)}`;

    untaken = [...untaken, { id, end, work, meant, changes, bytes }];
    announce();

    return answer(id, end);
  }

  function letGo(gone: Gone): void {
    for (const resolve of [...waiting.values()].flat()) {
      resolve({ item: undefined, gone });
    }

    waiting.clear();
  }

  function noticePerson(you: Picture["you"]): void {
    const now = you && personOf(you);

    if (person !== undefined && person !== now) {
      untaken = [];
      letGo("next person");
    }

    person = now;
  }

  function look(): void {
    const { you, connection, list } = client.picture();
    firstHistory ||= client.confirmed().historyId;
    noticePerson(you);

    if (connection === "live") {
      loadedHistory = client.history();
    }

    for (const item of list) {
      const { key, state } = item;

      const isWithoutEntry =
        state === "saved" && item.position === undefined && item.work.kind !== "changes";

      if (state === "waiting" || isWithoutEntry) {
        continue;
      }

      const heard = waiting.get(key) ?? [];

      waiting.delete(key);

      for (const resolve of heard) {
        resolve({ item });
      }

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

  function readWork(changes: ReadonlyArray<SavedChange>): UnsavedChanges {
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

    const placed = new Map(
      changes.flatMap(({ kind }) => {
        if (kind.case !== "create" && kind.case !== "move" && kind.case !== "setPoint") {
          return [];
        }

        const { objectId: id, point } = kind.value;
        const place = kind.case === "setPoint" ? kind.value.from : kind.value.place;

        return [[id, { id, place, point }] as const];
      }),
    );

    const after = { get: (id: string) => placed.get(id) ?? objects.get(id) };

    const work: UnsavedChanges = {
      kind: "changes",
      changes: changes.map((change, at) => readChange(canvas, change, types[at], after)),
    };

    works.set(changes, { types: types.join("\0"), work });

    return work;
  }

  async function settle(
    work: Work,
    { replaces, runOf }: { readonly replaces?: string | undefined; readonly runOf?: string } = {},
  ): Promise<Settled> {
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

    return new Promise((resolve) => {
      const hear = (end: Omit<Settled, "key">) => {
        resolve({ key, ...end });
      };

      if (isClosed) {
        hear({ item: undefined });
      } else {
        waiting.set(key, [...(waiting.get(key) ?? []), hear]);
        look();
      }
    });
  }

  function readFailure({ key, item, gone = "closed" }: Settled): EditResult<never> | undefined {
    if (item === undefined) {
      return { status: "undecided", id: key, ...whyGone[gone] };
    }

    const end = readEnd(item);

    if (end && item.work.kind === "changes") {
      return answer(
        key,
        retryOrder(client.picture(), untaken, isLoaded()).read(key, end, item.work.changes, item),
      );
    }

    return end && answer(key, end);
  }

  async function send(
    work: Asked,
    how: Parameters<typeof settle>[1] = {},
  ): Promise<EditResult<ReadonlyArray<string>>> {
    const settled = await settle(work, how);

    return readFailure(settled) ?? { status: "saved", nodes: idsOf(work.changes) };
  }

  async function save<Changes extends OneOrMore<Change>>(
    changes: Changes,
    agent?: Run,
    initial = false,
  ): Promise<EditResult<ResultsOf<Changes>>> {
    if (isClosed) {
      throw new Error("the canvas is closed");
    }

    if (agent?.wasRestored()) {
      return turnAway(runIsOver);
    }

    const given: ReadonlyArray<Change> = "kind" in changes ? [changes] : changes;

    if (initial && given.length > 65_536) {
      return turnAway({
        status: "refused",
        code: "too_large",
        canSendAgain: false,
        message: "There are too many nodes for one initial edit.",
        next: "Start with fewer nodes.",
      });
    }

    const list = given.map((change) => ({ ...change }));
    const meant = meantBy(list);
    const history = client.history();

    const placeholder: InitialName | undefined = initial
      ? { madeIn: history, madeAt: 0, random: new Uint8Array(16) }
      : undefined;

    let index = 0;
    let nextId = newId;

    if (placeholder !== undefined) {
      nextId = () => initialId(placeholder.random, index++);
    } else if (idsInOrder && list.length > 1 && list.every(({ kind }) => kind === "create")) {
      const ids = list.map(newId).sort();

      nextId = () => ids[index++] ?? newId();
    }

    let written = writeChanges(
      canvas,
      list,
      nextId,
      canvas === Drawing && !initial ? strokeOrders(client.picture, lastOrder) : undefined,
      client.picture().objects,
    );

    const refuse = (end: Refusal) =>
      putAside(end, { kind: "changes", changes: list.map(readAsked) }, meant, []);

    if (written.tag === "invalid") {
      return refuse(invalid(written.message));
    }

    if (initial && list.some((change) => change.kind !== "create")) {
      return refuse(invalid("Only creates can initialize a canvas."));
    }

    const hasInitialForHistory = () =>
      client
        .picture()
        .list.some(
          (item) =>
            (item.state !== "saved" || item.position === undefined) &&
            isInitialWork(item.work) &&
            item.work.kind === "changes" &&
            item.work.initial?.madeIn === history,
        );

    if (initial && hasInitialForHistory()) {
      return refuseInitial();
    }

    if (initial && (history === "" || client.picture().you === undefined)) {
      return turnAway(notLoaded);
    }

    const wrongType = findWrongType(meant);

    if (wrongType !== undefined) {
      return refuse(wrongType);
    }

    if (client.picture().you === undefined) {
      if (initial) {
        return turnAway(notLoaded);
      }

      return putAside(notLoaded, readWork(written.changes), meant, written.changes);
    }

    if (!initial && agent === undefined && mustLoadFirst(written.changes)) {
      return putAside(notLoaded, readWork(written.changes), meant, written.changes);
    }

    const work: Asked =
      agent === undefined
        ? {
            kind: "changes",
            changes: written.changes,
            ...(placeholder !== undefined && { initial: placeholder }),
          }
        : {
            ...{ kind: "changes", changes: agent.seen.sign(written.changes) },
            ...{ run: agent.run, countsIn: agent.runOf },
          };

    if (!hasRoomFor(held(), [weigh(work)])) {
      return turnAway(tooMany);
    }

    const prepared = !initial
      ? work
      : prepareWork(work, async () => {
          const name = await client.initialName(history);
          let at = 0;

          const ready = writeChanges(
            canvas,
            list,
            () => initialId(name.random, at++),
            undefined,
            client.picture().objects,
          );

          if (ready.tag === "invalid") {
            throw new Error(ready.message);
          }

          written = ready;

          if (agent === undefined) {
            work.changes = ready.changes;
            work.initial = name;
          } else {
            work.changes = agent.seen.sign(ready.changes);
          }

          return work;
        });

    let ended: Awaited<ReturnType<typeof send>>;

    try {
      ended = await send(prepared, agent && { runOf: agent.runOf });
    } catch (error) {
      if (Error.isError(error) && error.name === "RunIsOver") {
        return turnAway(runIsOver);
      }

      throw error;
    }

    if (ended.status !== "saved") {
      return ended;
    }

    const restored =
      agent !== undefined && (agent.wasRestored() || agent.runOf !== client.confirmed().historyId);

    const nodes = written.ids.map((id) => (restored ? null : (find(id) ?? null)));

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
    const picture = client.picture();
    const item = picture.list.find(({ key }) => key === id);
    const previous = own?.end ?? (item && (readEnd(item) ?? readHeldBack(item)));

    let work: Work | undefined =
      own === undefined ? item?.work : { kind: "changes", changes: own.changes };

    if (previous === undefined || work === undefined) {
      throw new Error(`there is no unsaved work ${id}`);
    }

    const end =
      work.kind === "changes"
        ? retryOrder(picture, untaken, isLoaded()).read(id, previous, work.changes, item)
        : previous;

    if (!end.canSendAgain) {
      return answer(id, end);
    }

    if (client.picture().you === undefined) {
      return answer(id, notLoaded);
    }

    if (own && canvas === Drawing) {
      if (mustLoadFirst(own.changes)) {
        return answer(id, notLoaded);
      }

      const changes = placeStrokes(own.changes, strokeOrders(client.picture, lastOrder));
      const content = encodeEditContent({ changes, run: 0, countsIn: "", ...largestName });

      if (!content.ok) {
        const large = invalid(
          "These changes are too large for one edit. Save them in smaller steps.",
        );

        untaken = untaken.map((each) => (each === own ? { ...each, end: large } : each));
        announce();

        return answer(id, large);
      }

      const others = untaken.filter((item) => item !== own);

      if (!hasRoomFor(held(others), [content.bytes.length])) {
        return answer(id, tooMany);
      }

      work = { kind: "changes", changes };
    }

    const wrongType = own && findWrongType(own.meant);

    if (wrongType !== undefined) {
      untaken = untaken.map((each) => (each === own ? { ...each, end: wrongType } : each));
      announce();

      return answer(id, wrongType);
    }

    untaken = untaken.filter((each) => each !== own);

    const refusal = work.kind === "end" || work.kind === "undo" ? whyNot(work) : undefined;

    if (refusal !== undefined) {
      return answer(id, refusal);
    }

    const replaces = own === undefined ? id : undefined;

    try {
      if (work.kind !== "changes") {
        const settled = await settle(work, again(work, replaces));

        return readFailure(settled) ?? { status: "saved", nodes: [] };
      }

      const ended = await send(work, again(work, replaces));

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
    const picture = client.picture();
    const retry = retryOrder(picture, untaken, isLoaded());

    const ofClient = picture.list.flatMap((item): Array<Unsaved> => {
      const end = readEnd(item) ?? readHeldBack(item);
      const asked = askedIn(item);
      const work = asked === undefined ? requestIn(item) : readWork(asked.changes);

      return end === undefined || work === undefined
        ? []
        : [
            {
              ...(asked ? retry.read(item.key, end, asked.changes, item) : end),
              ...{ id: item.key, work },
              isOnDevice: !item.key.startsWith("new/"),
            },
          ];
    });

    const ofPage = untaken.map(({ id, end, work, changes }) => ({
      ...retry.read(id, end, changes),
      ...{ id, work, isOnDevice: false },
    }));

    const before = new Map(known.map((each) => [each.id, each]));

    const now = retry.order([...ofClient, ...ofPage]).map((each) => {
      const old = before.get(each.id);

      return old?.code === each.code &&
        old.message === each.message &&
        old.next === each.next &&
        old.canSendAgain === each.canSendAgain &&
        old.isChecking === each.isChecking &&
        isSameWork(old.work, each.work)
        ? old
        : each;
    });

    if (now.length !== known.length || now.some((each, at) => each !== known[at])) {
      known = now;
    }

    return known;
  }

  function whyNot({ kind, target }: Request): Refusal | undefined {
    const { you, runs, mayUndo = "yes" } = client.picture();

    if (you === undefined) {
      return tooEarly;
    }

    if (runs.every(({ number }) => number !== target)) {
      return noSuchRun;
    }

    return kind === "end" || mayUndo === "yes"
      ? undefined
      : {
          "not looked": notLooked,
          "saving first": savingFirst,
          "no connection": noConnection,
          "no device": noDevice,
        }[mayUndo];
  }

  async function ask(work: Request, history: string): Promise<WriteResult> {
    if (isClosed) {
      throw new Error("the canvas is closed");
    }

    const shown = history || firstHistory;

    if (shown !== "" && shown !== client.announced().id) {
      return turnAway({
        ...noSuchRun,
        message: "The canvas was restored. This number can now belong to another run.",
        next: "Look at the runs that the canvas has now.",
      });
    }

    const refusal = whyNot(work);

    if (refusal !== undefined) {
      return turnAway(refusal);
    }

    const settled = await settle(work);

    return readFailure(settled) ?? { status: "saved" };
  }

  async function request(work: Exclude<Work, Asked>, runOf: string): Promise<number | undefined> {
    const settled = await settle(work, { runOf });
    const { item } = settled;
    const failure = readFailure(settled);

    if (failure !== undefined && failure.status !== "saved") {
      throw new Error(`${failure.message} ${failure.next}`);
    }

    return item?.state === "saved" ? item.position : undefined;
  }

  return {
    edit: <Changes extends OneOrMore<Change>>(changes: Changes) => watched(save(changes)),
    initialize: <Changes extends OneOrMore<Change>>(changes: Changes) =>
      watched(save(changes, undefined, true)),
    editIn:
      (agent: Run) =>
      <Changes extends OneOrMore<Change>>(changes: Changes) =>
        watched(save(changes, agent)),
    request: (work: Exclude<Work, Asked>, runOf: string) => watched(request(work, runOf)),
    unsaved: readUnsaved,
    drop: async (id: string): Promise<void> => {
      if (untaken.some((each) => each.id === id)) {
        untaken = untaken.filter((each) => each.id !== id);
        announce();
      } else {
        await client.seen(id);

        for (const resolve of waiting.get(id) ?? []) {
          resolve({ item: undefined, gone: "dropped" });
        }

        waiting.delete(id);
      }
    },
    stop: (target: number, history: string) =>
      watched(ask({ kind: "end", target, reason: "stopped" }, history)),
    undo: (target: number, history: string) => watched(ask({ kind: "undo", target }, history)),
    sendAgain: (id: string) => watched(repeat(id)),
    look,
    isFull: (): boolean => isFull(held()),
    close: (): void => {
      isClosed = true;
      letGo("closed");
    },
  };
}
