import {
  type Named,
  type HoldBack,
  identity,
  isOld,
  isStartOrUndo,
  isUnresolved,
  savedAt,
  setOldAside,
  textOf,
  undoMeaning,
  workOf,
} from "./meaning.ts";
import { type Core, requireSameVersion, type WrittenObject } from "@sanguine.build/core";
import {
  type Hold as AskedHold,
  type Answer,
  type Change,
  type ClientMessageKind,
  type Edit,
  encodeClientMessage,
  encodeEditContent,
  type Entries,
  type EntryPart,
  type Field,
  type Found,
  type Held,
  LaterReason,
  type PeerDrag,
  ReconnectReason,
  RefusalReason,
  RunEnd,
  type SavedEdit,
  type Sender,
  type Welcome,
} from "@sanguine.build/proto/v1";
import { holdObjects, protocol } from "@sanguine.build/proto/protocol";
import { type OpenServerMessage, openServerMessage } from "@sanguine.build/proto/v1/open";
import { dragBufferBytes, patience, places } from "./budget.ts";
import { withOwnSignals } from "./clock.ts";
import { Broken, type Copy, type CopyOptions, type KnownKind, newCopy, newReader } from "./copy.ts";
import { type Hold, newHolds } from "./holds.ts";
import { type InitialName, isInitialEdit, isInitialWork, preparations } from "./initial.ts";
import { type Difference, isSame } from "./objects.ts";
import { addPart, type Unfinished } from "./parts.ts";
import { isStop, nextToSend } from "./places.ts";
import type { Run } from "./runs.ts";
import type { Grant, Passes } from "./passes.ts";
import type { Confirmed } from "./seen.ts";

export type { Difference } from "./objects.ts";

export type { KeptPart, Run } from "./runs.ts";

export type { GetPass, Passes } from "./passes.ts";

export type { WrittenObject } from "@sanguine.build/core";

export { holdObjects };

/** `too_fast`: this person or their agents save more than everybody can follow. `server_quiet`:
 * the server does not know if the canvas is still its own (O3). `read_only`: nobody can save (R4).
 * `storage_full`: the server has no space left. `needs_snapshot`: the server has to save a copy of the
 * canvas first. */
export type WhyLate = "too_fast" | "server_quiet" | "read_only" | "storage_full" | "needs_snapshot";

function whyLateFor(reason: LaterReason): WhyLate {
  switch (reason) {
    case LaterReason.unspecified:
    case LaterReason.tooFast:
      return "too_fast";
    case LaterReason.readOnly:
      return "read_only";
    case LaterReason.storageFull:
      return "storage_full";
    case LaterReason.needsSnapshot:
      return "needs_snapshot";
    default:
      return "server_quiet";
  }
}

/**
 * `open` was never sent. `sent` waits for its answer. `saved` waits for its entry. An edit leaves
 * the list when its entry loads or when it is refused.
 */
export type OpenEdit = Named & { state: "open" | "sent" | "saved" };

/**
 * Nobody saved it, or nobody can tell. The server has looked for one that is `not saved`. `left` never
 * reached a server. Only the server knows about one that is `asked`, and the page asks it (E12).
 */
export type Problem =
  | { state: "refused"; reason: RefusalReason | "not saved"; held?: ReadonlyArray<Held> }
  | { state: "asked" }
  | { state: "unknown" }
  | { state: "left" };

/**
 * `historyId` is that of the click, or empty when the page did not know it. A restore changes it.
 * `isUnknown`: nobody can tell any more what became of an undo of another version. It stays unresolved.
 */
export type UnseenEdit = Named & {
  how: Problem;
  historyId: string;
  isUnknown?: boolean | undefined;
  /** A start or an undo that goes out once every undo of another version is resolved (E14). */
  goesAfter?: boolean | undefined;
};

/** What the device keeps, so that no edit is lost when the page closes. */
export type Kept = {
  /** Whose work this is. Empty in a record from before we kept it. */
  person: string;
  clientId: string;
  historyId: string;
  nextNumber: number;
  edits: ReadonlyArray<OpenEdit>;
  /** They ended without being saved, and the person has not decided about them yet. */
  unseen: ReadonlyArray<UnseenEdit>;
};

export interface Device {
  readonly load: () => Promise<Kept | undefined>;
  /**
   * Resolves when the device has it. No edit is sent before that. The record of a closed tab changes
   * in the same write, or goes away when it has no `kept`.
   */
  readonly keep: (kept: Kept, closed?: ClosedRecord) => Promise<void>;
  /** Leaves the record as it is for its person, and goes on with a new one. */
  readonly startAnew?: () => Promise<void>;
}

export type ClosedRecord = { name: string; kept: Kept | undefined };

export type Clock = {
  /** Ends early when `stopped` does. */
  readonly sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
  /** In milliseconds. It never goes back, and it counts the time in which the computer slept. */
  readonly now: () => number;
};

export type Socket = {
  readonly send: (message: Uint8Array) => void;
  /** Bytes still waiting to leave the page. A drag can skip a place when the socket is full. */
  readonly bufferedAmount?: number;
  /**
   * Asks the host whether the connection lives. The answer goes to `answered`. Without this, the client
   * asks the room.
   */
  readonly ask?: () => void;
  /**
   * Comes right before a `close` after which this page connects again. A host can then keep its place.
   * Without this, both kinds of `close` look the same.
   */
  readonly willReturn?: () => void;
  readonly close: () => void;
};

export type Listener = {
  readonly opened: () => void;
  readonly answered: () => void;
  readonly received: (message: Uint8Array) => void;
  /** Also when the connection never opened. */
  readonly closed: () => void;
};

export type Tab = {
  readonly openCore: () => Promise<Core>;
  readonly device: Device;
  readonly clock: Clock;
  readonly connect: (listener: Listener) => Socket;
  readonly digest: (content: Uint8Array) => Promise<Uint8Array>;
  /** From 0 up to 1. */
  readonly random: () => number;
  /** Sixteen random bytes that nobody can guess. They name an edit, and this page (E2, E7). */
  readonly newName: () => Uint8Array;
  readonly report: (problem: Error) => void;
  /** Without it, the server signs for its people itself (S10). Whoever opened it closes it. */
  readonly passes?: Passes | undefined;
  /** A place at the copy that all agents of a process share. Without it, the tab has one of its own. */
  readonly joinCopy?: ((options: Omit<CopyOptions, "core">) => Promise<Copy>) | undefined;
  /** Says at once and after each change whether the person can see the page. Gives the way to stop. */
  readonly watchSight?: (hear: (isInSight: boolean) => void) => () => void;
};

/**
 * What a person or an agent asks for. Only an agent acts in a `run`, and it names the run in each work
 * but a start. The position at which a start is saved is the number of its run. An end and an undo are
 * about the run `target`. `countsIn` is the history of the run in which an agent acts, and of every
 * `seenUpTo` of its changes (E11, E15).
 */
export type Work =
  | {
      kind: "changes";
      changes: ReadonlyArray<Change>;
      run?: number;
      countsIn?: string;
      initial?: InitialName;
    }
  | { kind: "start"; name: string; plannedObjects: number }
  | {
      kind: "end";
      target: number;
      reason: Exclude<keyof typeof RunEnd, "unspecified">;
      run?: number;
      countsIn?: string;
    }
  | { kind: "undo"; target: number; run?: number; countsIn?: string };

/**
 * One piece of work that is not settled, or whose end the person has not seen yet. `waiting` work is
 * safe from a closed tab once it is `kept`. `isFromBefore` says that the canvas was restored since.
 *
 * An undo is `saved` as soon as the log has an undo of its run, and an end as soon as the run is not
 * open, whoever did it (E14). Then `position` is the one of that entry.
 */
export type Item = { key: string; work: Work } & (
  | { state: "waiting"; step: "keeping" | "kept" | "sent" }
  | { state: "saved"; position: number | undefined }
  | {
      state: "refused";
      reason: RefusalReason | "not saved" | "not kept";
      /** Only when somebody holds an object of the edit. */
      held?: ReadonlyArray<Held>;
      isFromBefore: boolean;
    }
  | { state: "unknown"; isFromBefore: boolean }
  | { state: "left"; isFromBefore: boolean }
) & {
    /** The current connection has not confirmed that this closed-tab edit is absent. */
    isChecking?: boolean;
    /** It waits for an undo of another version, and the person can drop it. */
    isHeldBack?: boolean;
    /** Only for an undo of another version, which nobody sends again. */
    old?: "unproven" | "ended";
  };

export type Picture = {
  /** `live` once the picture has every entry that the server had when it said welcome. */
  connection: "offline" | "hello" | "live";
  /** The server has said welcome on this connection. Entries can still be missing. */
  isWelcome: boolean;
  /** The core stopped, and a new one did not open several times. The objects can be old. */
  isStuck: boolean;
  /** The same saved entry has stopped this page twice. */
  cannotLoad?: boolean;
  /**
   * Who is too old for the other. An old page tries no more until it loads again, and only the device
   * keeps its open edits until then. For an old server, the page goes on trying.
   */
  tooOld?: "page" | "server" | undefined;
  /**
   * What the passes of this page allow. `no_pass`: the app gives none now, and the page asks again.
   * `no_access`: the app says that this person may not come in, so the page asks no more until it loads
   * again. `view_only`: the server saves nothing of this person.
   */
  access?: "no_pass" | "no_access" | "view_only" | undefined;
  /** As many people as the server takes are here (W8). The page goes on trying. */
  isFull?: boolean;
  /** An edit stopped the core of the server, so this client sends nothing for a minute (R3). */
  isPaused: boolean;
  /**
   * Why the device takes nothing more. What it lacks waits on this page and is not sent. `blocked`:
   * another tab stands still in the middle of a write or a read, and keeps the others out.
   */
  noDevice: "full" | "blocked" | null;
  /**
   * Why the server has open edits of this page and does not save them yet. Nothing is lost, and the
   * page need not send anything again.
   */
  whyLate: WhyLate | null;
  /**
   * The newest saved entry when the last welcome said that the canvas can only be read (R4), and 0
   * otherwise. A page below it lacks saved work that nobody can show now.
   */
  unreadUpTo: number;
  /** Who this page is for the server. Nobody knows it before the first welcome. */
  you: Sender | undefined;
  /**
   * Live; copy it to keep an old state. An object in it is never changed: a changed one is a new
   * value, and an unchanged one stays the same value. Nobody may write into the bytes of a value. The
   * order says nothing.
   */
  objects: ReadonlyMap<string, WrittenObject>;
  /** Everything that the person may still have to know about. */
  list: ReadonlyArray<Item>;
  /**
   * Every run in the log, newest first. It fits `objects`: an undo that still waits shows in `list`
   * only.
   */
  runs: ReadonlyArray<Run>;
};

class RunIsOver extends Error {
  override name = "RunIsOver";
}

class InvalidContent extends Broken {
  readonly invalidContent = true;
}

type Announced = { readonly id: string };

/** W9. Only the connection of the open page shows drags, never a helper for a closed tab. */
export type Drags = {
  readonly hear: (drag: PeerDrag) => boolean;
  readonly saved: (edit: SavedEdit, position: number) => void;
  readonly clear: () => boolean;
  readonly stop: () => void;
};

export interface Client {
  readonly picture: () => Picture;
  /** Up to where the picture has the saved work, without the guesses of this client. */
  readonly confirmed: () => Confirmed;
  /**
   * Gives the key that the work has in the list from now on, once it shows and the device has it. It
   * can take the place of an item of the list, in the same write.
   *
   * A second click on an undo or an end that waits gives the key of the first one. When there is
   * nothing left to do, nothing is sent, and the work is `saved` at once. It rejects, and the list
   * stays as it is, when `target` is no run in `runs`, or when it would replace an item with
   * `isFromBefore`: after a restore, the number can mean another run.
   *
   * Give `runOf` the object that this client's `announced()` returned before the start. A restore
   * ends the run, so `add` then rejects with `RunIsOver` before sending anything (E11). A string
   * checks only the latest id and cannot detect a return to an earlier server.
   */
  readonly add: (work: Work, replaces?: string, runOf?: string | Announced) => Promise<string>;
  /** The id of the history the client has opened. Empty until the device or the server names one. */
  readonly history: () => string;
  /**
   * The history that the server named last. Runs begin and go on only in this one. After the news of
   * a restore, `history` stays behind it until a core for the restored canvas has opened. Each change
   * gives a new object, even if a previous server later welcomes the page with an earlier id (E11).
   */
  readonly announced: () => Announced;
  /** The history in which this saved item of the list was saved. */
  readonly savedIn: (key: string) => string;
  /** The deterministic name of the initial edit of a history. */
  readonly initialName: (madeIn: string) => Promise<InitialName>;
  /**
   * Keeps agents away from these objects while a person has them in the hand. It never waits and never
   * fails, and no edit of a person needs it.
   */
  readonly hold: (objectIds: ReadonlyArray<string>) => Hold;
  /**
   * The newest place of a selection, or no objects to let go. Call after `add` on a drop. A room
   * without group support gets single-object gestures only. The page sends up to 100 objects. The
   * room can show fewer, depending on its object limit and the bytes left for each reader.
   * An object of `waiting` was dropped, but its edit is not in `add` yet, so it is not let go.
   * Resolves with whether this place went out.
   */
  readonly drag: (
    objectIds: ReadonlyArray<string>,
    fields: ReadonlyArray<Field>,
    until?: AbortSignal,
    waiting?: ReadonlySet<string>,
  ) => Promise<boolean>;
  /** Takes an ended edit off the list, because the person has seen it. */
  readonly seen: (key: string) => Promise<void>;
  /** Calls `onChange` soon, because something around this client changed. */
  readonly announce: () => void;
  /** An undo of another version is unresolved here, so starts and undos wait. */
  readonly isHolding: () => boolean;
  /** Looks again at what may go out, after the answer of `holdBack` has changed. */
  readonly goOn: () => Promise<void>;
  readonly adopt: (
    unseen: ReadonlyArray<UnseenEdit>,
    closed: ClosedRecord,
    person: string,
  ) => Promise<void>;
  /**
   * Takes nothing more, and resolves once the device has all that `add` took before. It reports what
   * the device did not keep, because that is lost now.
   */
  readonly close: () => Promise<void>;
}

type Connection = {
  socket: Socket | undefined;
  grant: Grant | undefined;
  state: "hello" | "live";
  newest: number;
  loaded: PromiseWithResolvers<void>;
  onWay: ReadonlySet<number>;
  late: ReadonlySet<number>;
  asked: ReadonlySet<number>;
  isAsking: boolean;
  toAsk: ReadonlyArray<Edit>;
  readonly questions: Map<string, Edit | undefined>;
  readonly notInLog: WeakSet<Edit>;
  readonly dragging: Map<string, number>;
  canDragGroups: boolean;
  unfinished: Unfinished | undefined;
  parts: number;
  later: number;
  whyLate: WhyLate;
  told: number;
  quiet: AbortController;
  over: AbortController;
};

type SavedOriginal = Pick<Edit, "madeIn" | "madeAt" | "random" | "digest">;

type Saved = {
  key: string;
  work: Work;
  position: number;
  historyId: string;
  original?: SavedOriginal;
};

type Request = Extract<Work, { target: number }>;

/** A device rejects with it when nothing gets in or out. The write is then surely not kept. */
export class DeviceBlocked extends Error {
  override readonly name = "DeviceBlocked";
}

export const isBlocked = (error: unknown): error is Error =>
  Error.isError(error) && error.name === "DeviceBlocked";

const isSameRecord = (one: Kept, other: Kept): boolean =>
  one.person === other.person &&
  one.clientId === other.clientId &&
  one.historyId === other.historyId &&
  one.nextNumber === other.nextNumber &&
  one.edits.length === other.edits.length &&
  one.edits.every(
    ({ edit, state }, index) =>
      edit === other.edits[index]?.edit && state === other.edits[index].state,
  ) &&
  one.unseen.length === other.unseen.length &&
  one.unseen.every((each, index) => each === other.unseen[index]);

/** The person who is responsible for what this author does. */
export const personOf = ({ id, agent }: Sender): string => agent?.personId ?? id;

const keys = new WeakMap<Edit, string>();

const replyKey = (random: Uint8Array, number: number): string => `${textOf(random)}:${number}`;

function distinguish(existing: ReadonlyArray<Named>, incoming: ReadonlyArray<Named>): void {
  const known = new Map(existing.map(({ edit }) => [keyOf(edit), edit]));

  for (const { edit } of incoming) {
    const key = keyOf(edit);
    const other = known.get(key);

    if (other !== undefined && identity(other) !== identity(edit)) {
      keys.set(edit, identity(edit));
    }

    known.set(keyOf(edit), edit);
  }
}

/** Competing initial edits share a wire id but need separate handles on the device. */
export function keyOf(edit: Edit): string {
  const key =
    keys.get(edit) ??
    (isInitialEdit(edit) ? `${textOf(edit.random)}/${textOf(edit.digest)}` : textOf(edit.random));

  keys.set(edit, key);

  return key;
}

const isNot =
  (key: string) =>
  ({ edit }: { edit: Edit }): boolean =>
    keyOf(edit) !== key;

/** The run in which the work acts. A person acts in none, and 0 says the same. */
export const runIn = (work: Work): number | undefined =>
  work.kind === "start" || work.run === 0 ? undefined : work.run;

type Content = Pick<Edit, "changes" | "run" | "request" | "countsIn">;

type EditName = Pick<Edit, "madeIn" | "madeAt" | "random">;

const originalOf = ({ madeIn, madeAt, random, digest }: Edit): SavedOriginal => ({
  madeIn,
  madeAt,
  random,
  digest,
});

function contentOf(work: Work, clickedIn: string, runOf = ""): Content {
  switch (work.kind) {
    case "changes":
      return { changes: work.changes, run: work.run ?? 0, countsIn: work.countsIn ?? runOf };
    case "start": {
      const { name, plannedObjects } = work;

      return {
        ...{ changes: [], run: 0, countsIn: "" },
        request: { kind: { case: "startRun", value: { name, plannedObjects } } },
      };
    }

    case "end": {
      const { target, reason, run = 0 } = work;

      return {
        ...{ changes: [], run, countsIn: work.countsIn ?? (run === 0 ? clickedIn : runOf) },
        request: { kind: { case: "endRun", value: { run: target, reason: RunEnd[reason] } } },
      };
    }

    case "undo":
      return {
        ...{ changes: [], run: work.run ?? 0 },
        countsIn: work.countsIn ?? (runIn(work) === undefined ? clickedIn : runOf),
        request: { kind: { case: "undoRun", value: { run: work.target } } },
      };
  }
}

const withHistory = (work: Work, runOf: string | undefined): Work =>
  runOf === undefined ||
  runIn(work) === undefined ||
  work.kind === "start" ||
  work.countsIn !== undefined
    ? work
    : { ...work, countsIn: runOf };

const isRequest = (work: Work): work is Request => work.kind === "end" || work.kind === "undo";

const isSameRequest = (one: Work, other: Request): boolean =>
  one.kind === other.kind && one.target === other.target;

const isDoneBy = (work: Work, { number, state }: Run): boolean =>
  isRequest(work) &&
  work.target === number &&
  (work.kind === "undo" ? state.case === "undone" : state.case !== "open");

function isDone(
  work: Work,
  outcome: Answer["outcome"],
  by: Sender | undefined,
  run: Run | undefined,
): boolean {
  if (work.kind === "undo") {
    return outcome.case === "undone";
  }

  const isRunOver = outcome.case === "refused" && outcome.value.reason === RefusalReason.runEnded;

  if (work.kind !== "end" || !isRunOver) {
    return false;
  }

  if (by?.agent === undefined) {
    return runIn(work) === undefined;
  }

  const isOwn = run === undefined || (run.agent === by.id && run.person === by.agent.personId);

  return work.run === work.target && isOwn;
}

const named = (edit: Edit, initial?: InitialName): Pick<Item, "key" | "work"> => ({
  key: keyOf(edit),
  work: workOf(edit, initial),
});

const worthAsking = (ended: ReadonlyArray<UnseenEdit>): Array<Edit> =>
  ended.flatMap(({ edit, how, isUnknown, goesAfter }) =>
    how.state === "unknown" || isUnknown === true || (goesAfter && how.state === "left")
      ? []
      : [edit],
  );

function itemOf(each: OpenEdit, initial?: InitialName): Item {
  const item: Item = {
    ...named(each.edit, initial),
    ...(each.state === "saved"
      ? { state: "saved", position: undefined }
      : { state: "waiting", step: each.state === "open" ? "kept" : "sent" }),
  };

  const at = savedAt.get(each);

  if (at) {
    savedAt.set(item, at);
  }

  return item;
}

function endOf(
  how: Problem,
  outcome: Found["outcome"],
): Problem | { state: "saved"; position: number } {
  switch (outcome.case) {
    case "saved":
      return { state: "saved", position: outcome.value.position };
    case "notInLog":
      return how.state === "asked" ? { state: "refused", reason: "not saved" } : how;
    case "refused":
      return { state: "refused", reason: outcome.value.reason };
    case "cannotTell":
      return { state: "unknown" };
    default:
      return how;
  }
}

/**
 * `onChange` hears which objects differ since its last call, and `picture` has exactly them then. All
 * three sets are empty when only the rest of the picture changed. A mistake in it stays outside: it
 * never ends the connection. `checkUndo` rejects when an undo has to wait. It runs in the turn of the
 * undo, so whatever was clicked later stays behind it.
 */
export async function openClient(
  tab: Tab,
  onChange: (difference: Difference) => void,
  checkUndo: () => Promise<void> = async () => {},
  holdBack: () => HoldBack = () => "no",
  drags?: Drags,
): Promise<Client> {
  const { openCore, device, connect, digest, random, newName, report, passes, watchSight } = tab;
  const page = newName();
  const loaded = await device.load();
  const kept = loaded && setOldAside(loaded);

  if (kept !== undefined) {
    distinguish([], [...kept.edits, ...kept.unseen]);
  }

  const initialNames = new Map<string, InitialName>();
  const initialPending = new Map<string, Promise<InitialName>>();
  const initialByKey = new Map<string, InitialName>();

  function initialNameFor(madeIn: string): Promise<InitialName> {
    const known = initialNames.get(madeIn);

    if (known !== undefined) {
      return Promise.resolve(known);
    }

    const waiting = initialPending.get(madeIn);

    if (waiting !== undefined) {
      return waiting;
    }

    const pending = digest(new TextEncoder().encode(`initialize:${madeIn}`)).then(
      (hash) => {
        const name = { madeIn, madeAt: 0, random: hash.slice(0, 16) } as const;

        initialNames.set(madeIn, name);
        initialPending.delete(madeIn);

        return name;
      },
      (error: unknown) => {
        initialPending.delete(madeIn);
        throw error;
      },
    );

    initialPending.set(madeIn, pending);

    return pending;
  }

  async function initialNameOf(edit: Edit): Promise<InitialName | undefined> {
    if (!isInitialEdit(edit)) {
      return undefined;
    }

    const name = await initialNameFor(edit.madeIn);

    return isSame(name.random, edit.random) ? name : undefined;
  }

  for (const each of [...(kept?.edits ?? []), ...(kept?.unseen ?? [])]) {
    const name = await initialNameOf(each.edit);

    if (name !== undefined) {
      initialByKey.set(keyOf(each.edit), name);
    }
  }

  const [clock, stopped] = [withOwnSignals(tab.clock), new AbortController()];

  const forCopy = {
    ...{ openCore, historyId: kept?.historyId ?? "" },
    failed: () => {
      announce();
    },
  };

  async function openFirst(): Promise<Copy> {
    const core = await openCore();

    requireSameVersion(core);

    return newCopy({ ...forCopy, core });
  }

  const copy = await (tab.joinCopy === undefined ? openFirst() : tab.joinCopy(forCopy));
  const reader = newReader();
  let sender: Sender | undefined;
  let person = kept?.person;
  let clientId = kept?.clientId ?? "";
  let historyId = kept?.historyId ?? "";
  let serverHistory = Object.freeze({ id: historyId });
  let nextNumber = kept?.nextNumber ?? 1;
  let edits: ReadonlyArray<OpenEdit> = kept?.edits ?? [];
  let unseen: ReadonlyArray<UnseenEdit> = kept?.unseen ?? [];
  let saved: ReadonlyArray<Saved> = [];
  let recorded = { edits, unseen, saved, editsIn: historyId };
  let written: Kept | undefined;
  let onDevice = { clientId, historyId, nextNumber, edits, unseen };
  let dismissed: ReadonlySet<string> = new Set();
  let visible = { ...recorded, position: 0, runs: copy.shown().runs.list(), historyId };
  let keeping: ReadonlyArray<Item & { replaces: string | undefined }> = [];

  let notKept: ReadonlyArray<{
    key: string;
    work: Work;
    historyId: string;
    isLost: boolean;
    retry?: Edit;
    separateKey?: string;
    content?: Uint8Array;
  }> = [];

  const lost = new WeakSet<Item>();
  const changed = new WeakSet<Item>();
  let lastKey = 0;
  let peopleBefore = 0;
  let connection: Connection | undefined;
  let pause: symbol | undefined;
  let isKeepingLater = false;
  let isHeldUp = false;
  let lacksRoom = false;
  let tooOld: Picture["tooOld"];
  let isFull = false;
  let unreadUpTo = 0;
  let mayOnlyLook = false;
  let isWaitingForPass = false;
  let needsNewId = false;
  let turns: Promise<void> = Promise.resolve();

  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = turns.then(work);

    turns = turn.then(
      () => {},
      () => {},
    );

    return turn;
  }

  function requireOpen(): void {
    if (stopped.signal.aborted) {
      throw new Broken("the canvas is closed");
    }
  }

  async function inOpenTurn<T>(work: () => Promise<T>): Promise<T> {
    requireOpen();

    return inTurn(work);
  }

  const initialOf = (edit: Edit): InitialName | undefined => {
    const name = initialByKey.get(keyOf(edit));

    return name?.madeIn === edit.madeIn ? name : undefined;
  };

  const workOfEdit = (edit: Edit): Work => workOf(edit, initialOf(edit));

  const namedEdit = (edit: Edit): Pick<Item, "key" | "work"> => named(edit, initialOf(edit));

  const madeAt = (): number => (copy.shown().historyId === historyId ? copy.shown().position : 0);

  const announce = () => {
    queueMicrotask(() => {
      onChange(copy.takeDifference());
    });
  };

  const holds = newHolds({
    ...{ clock, announce, stopped: stopped.signal, send: askForHold, watchSight },
    newestEdit: () => inTurn(async () => nextNumber - 1),
    openEdits: () => edits.flatMap(({ edit, state }) => (state === "saved" ? [] : [edit.number])),
  });

  async function keep(closed?: ClosedRecord): Promise<void> {
    const next = { person: person ?? "", clientId, historyId, nextNumber, edits, unseen };

    if (closed !== undefined || written === undefined || !isSameRecord(written, next)) {
      written = undefined;
      await device.keep(next, closed);
      written = next;
    }

    onDevice = { clientId, historyId, nextNumber, edits, unseen };
    recorded = { edits, unseen, saved, editsIn: historyId };
    dismissed = new Set();
  }

  function isCovered(): boolean {
    const isSameClient = onDevice.clientId === clientId && onDevice.historyId === historyId;

    return (
      (isSameClient || onDevice.edits.length === 0) &&
      unseen.every((each) => onDevice.unseen.includes(each)) &&
      edits.every(({ edit, state }) =>
        onDevice.edits.some(
          (old) =>
            old.edit === edit &&
            (old.state === state || (old.state === "sent" && state === "saved")),
        ),
      )
    );
  }

  function recordedAnyway(): typeof recorded {
    const isSameClient = onDevice.clientId === clientId && onDevice.historyId === historyId;

    if (!isSameClient && onDevice.edits.length > 0) {
      return recorded;
    }

    const still = new Set(unseen.map(({ edit }) => edit));
    const ended = onDevice.unseen.filter(({ edit }) => still.has(edit));

    const over = new Set([
      ...edits.flatMap(({ edit, state }) => (state === "saved" ? [edit] : [])),
      ...saved.map(({ key }) => key),
      ...ended.map(({ edit }) => edit),
    ]);

    return {
      saved,
      editsIn: historyId,
      unseen: ended,
      edits: [
        ...edits.filter(({ state }) => state === "saved"),
        ...onDevice.edits.filter(
          ({ edit }) => !over.has(edit) && !over.has(keyOf(edit)) && !dismissed.has(keyOf(edit)),
        ),
      ].toSorted((one, other) => one.edit.number - other.edit.number),
    };
  }

  function hearFailure(isNow: boolean): void {
    const isOther = isNow !== isHeldUp;

    isHeldUp = isNow;

    if (isKeepingLater && isOther) {
      announce();
    }
  }

  async function keepIfPossible(): Promise<boolean> {
    try {
      await keep();
      lacksRoom = false;

      return true;
    } catch (error) {
      hearFailure(isBlocked(error));

      if (!isKeepingLater) {
        report(
          new Broken("the device did not take a note, and the next one brings it", {
            cause: error,
          }),
        );
      }

      if (isCovered()) {
        recorded = { edits, unseen, saved, editsIn: historyId };
        lacksRoom = false;

        if (isHeldUp) {
          void keepLater();
        }

        return true;
      }

      recorded = recordedAnyway();
      lacksRoom = true;
      void keepLater();

      return false;
    }
  }

  async function keepLater(): Promise<void> {
    if (isKeepingLater) {
      return;
    }

    isKeepingLater = true;
    announce();

    while (isKeepingLater && !stopped.signal.aborted) {
      await clock.sleep(patience.fullMs, stopped.signal);
      await inTurn(async () => {
        if (stopped.signal.aborted || !(await keepIfPossible())) {
          return;
        }

        showKept();
        await sendNow();

        if (!lacksRoom && written !== undefined) {
          isKeepingLater = false;
          announce();
        }
      });
    }
  }

  function showStates(): void {
    const open = new Set(recorded.edits.map(({ edit }) => keyOf(edit)));
    const waiting = visible.edits.filter(({ edit }) => !open.has(keyOf(edit)));
    const held = new Set(waiting.map(({ edit }) => keyOf(edit)));

    visible = {
      ...visible,
      edits: [...waiting, ...recorded.edits].toSorted(
        (one, other) => one.edit.number - other.edit.number,
      ),
      unseen: recorded.unseen.filter(({ edit }) => !held.has(keyOf(edit))),
      saved: recorded.saved.filter(({ key }) => !held.has(key)),
    };
    announce();
  }

  const oldestOpenEdit = (): number =>
    !needsNewId && onDevice.clientId === clientId
      ? (onDevice.edits.find(({ state }) => state !== "saved")?.edit.number ?? onDevice.nextNumber)
      : 1;

  const underNewId = (list: ReadonlyArray<OpenEdit>): Array<Edit> =>
    list.map(({ edit }, index) =>
      needsNewId ? { ...edit, clientId: "not known yet", number: index + 1 } : edit,
    );

  function show(): void {
    copy.changeOver();

    try {
      if (sender !== undefined) {
        const areFromBefore =
          onDevice.edits.length > 0 &&
          onDevice.historyId !== historyId &&
          copy.shown().historyId === historyId;

        copy.preview(sender, areFromBefore ? [] : underNewId(recorded.edits));
      }

      copy.refresh();
    } catch (error) {
      showStates();

      if (!copy.isLoading()) {
        throw error;
      }

      return;
    }

    const { position, runs, historyId: its } = copy.shown();

    visible = { ...recorded, position, runs: runs.list(), historyId: its };
    announce();
  }

  function showKept(): void {
    try {
      show();
    } catch (error) {
      startOver(error);
    }
  }

  function send(kind: ClientMessageKind): void {
    const message = encodeClientMessage({ oldestOpenEdit: oldestOpenEdit(), kind });

    if (!message.ok) {
      throw new Broken(`the schema refuses a message: ${message.refusal.field}`);
    }

    connection?.socket?.send(message.bytes);
  }

  const isHolding = (): boolean => unseen.some(isUnresolved);
  const mustWait = (): boolean => isHolding() || holdBack() === "for an unresolved undo";

  const waitsForUndo = (now: Connection) => (each: OpenEdit) =>
    isStartOrUndo(each) && each.state !== "saved" && !now.onWay.has(each.edit.number);

  function holdWaiters(now: Connection): void {
    const held = edits.filter(waitsForUndo(now));

    if (held.length === 0) {
      return;
    }

    edits = edits.filter((each) => !held.includes(each));
    unseen = [
      ...unseen,
      ...held.map(({ state, ...rest }): UnseenEdit => ({
        ...rest,
        ...{ how: { state: state === "open" ? "left" : "asked" }, historyId, goesAfter: true },
      })),
    ];
    now.toAsk = [
      ...now.toAsk,
      ...held.filter(({ state }) => state === "sent").map(({ edit }) => edit),
    ];
  }

  function letWaitersGo(now: Connection): void {
    for (const each of unseen.filter(({ goesAfter }) => goesAfter === true)) {
      const { how: _, historyId: _its, goesAfter: _after, isUnknown: _not, ...rest } = each;

      if (each.how.state === "asked" && !now.notInLog.has(each.edit)) {
        return;
      }

      const edit = { ...each.edit, clientId, number: nextNumber };

      keys.set(edit, keyOf(each.edit));
      unseen = unseen.filter((other) => other !== each);
      edits = [...edits, { ...rest, edit, state: "open" }];
      nextNumber += 1;
    }
  }

  async function sortWaiters(now: Connection): Promise<void> {
    if (connection !== now || now.state !== "live") {
      return;
    }

    if (needsNewId || onDevice.clientId !== clientId) {
      return;
    }

    const before = { edits, unseen, nextNumber };

    if (mustWait()) {
      holdWaiters(now);
    } else if (holdBack() === "no") {
      letWaitersGo(now);
    }

    if (unseen === before.unseen) {
      return;
    }

    if (await keepIfPossible()) {
      showKept();
      askNow(now);
    } else {
      ({ edits, unseen, nextNumber } = before);
      recorded = recordedAnyway();
    }
  }

  const stillWaiting = (numbers: ReadonlySet<number>): ReadonlySet<number> =>
    new Set(
      edits
        .filter(({ edit, state }) => state === "sent" && numbers.has(edit.number))
        .map(({ edit }) => edit.number),
    );

  function markNext(now: Connection): ReadonlyArray<OpenEdit> {
    if (connection !== now || now.state !== "live" || pause !== undefined) {
      return [];
    }

    if (needsNewId || onDevice.clientId !== clientId) {
      return [];
    }

    const firstHeld = mustWait() || holdBack() !== "no" ? edits.findIndex(waitsForUndo(now)) : -1;

    const mayGo =
      firstHeld >= 0
        ? edits.filter(
            ({ edit }, index) =>
              index < firstHeld ||
              now.onWay.has(edit.number) ||
              (sender?.agent === undefined && isStop(edit)),
          )
        : edits;

    const next = nextToSend(mayGo, now.onWay, sender?.agent !== undefined, now.questions.size);

    if (next.length > 0) {
      const marked = new Set(next);

      edits = edits.map((each) => (marked.has(each) ? { ...each, state: "sent" } : each));
      now.onWay = stillWaiting(now.onWay.union(new Set(next.map(({ edit }) => edit.number))));
    }

    return next;
  }

  async function keepMarked(
    now: Connection,
    marked: ReadonlyArray<OpenEdit>,
  ): Promise<ReadonlyArray<OpenEdit>> {
    if (await keepIfPossible()) {
      return marked;
    }

    const wereOpen = new Set(marked.flatMap(({ edit, state }) => (state === "open" ? [edit] : [])));

    edits = edits.map((each) => (wereOpen.has(each.edit) ? { ...each, state: "open" } : each));
    now.onWay = stillWaiting(now.onWay);

    return marked.filter(({ edit }) => !wereOpen.has(edit));
  }

  function sendMarked(now: Connection, marked: ReadonlyArray<OpenEdit>): void {
    if (connection !== now || marked.length === 0) {
      return;
    }

    for (const { edit } of marked) {
      send({ case: "edit", value: edit });
    }

    holds.sent(marked.map(({ edit }) => edit.number));

    const numbers = new Set(marked.map(({ edit }) => edit.number));

    void waitForAnswers(now, numbers);
    void pingLater(now, numbers);
  }

  function keptDrop(edit: Edit): void {
    const now = connection;

    if (!now?.dragging.size) {
      return;
    }

    for (const { kind } of edit.changes) {
      if (kind.case !== "unknown") {
        const { objectId } = kind.value;
        const next = now.dragging.get(objectId);

        if (next !== undefined && edit.number >= next) {
          now.dragging.set(objectId, edit.number + 1);
        }
      }
    }
  }

  function sendDrag(
    [objectId = "", ...objectIds]: ReadonlyArray<string>,
    fields: ReadonlyArray<Field>,
    nextEdit: number,
  ): void {
    const more = objectIds.length === 0 ? undefined : { objectIds };

    send({ case: "drag", value: { objectId, fields, nextEdit, more } });
  }

  function drag(
    ids: ReadonlyArray<string>,
    fields: ReadonlyArray<Field>,
    until?: AbortSignal,
    waiting?: ReadonlySet<string>,
  ): Promise<boolean> {
    const now = connection;

    if (!drags || now?.state !== "live") {
      return Promise.resolve(false);
    }

    return inTurn(async () => {
      if (
        until?.aborted ||
        connection !== now ||
        connectionState() !== "live" ||
        access() !== undefined ||
        needsNewId
      ) {
        return false;
      }

      try {
        const places = new Set(ids);

        if (places.size > holdObjects || (places.size > 1 && !now.canDragGroups)) {
          places.clear();
        }

        const over = Map.groupBy(
          [...now.dragging].filter(
            ([objectId]) => !places.has(objectId) && waiting?.has(objectId) !== true,
          ),
          ([, nextEdit]) => nextEdit,
        );

        const together = now.canDragGroups ? holdObjects : 1;

        for (const [nextEdit, group] of over) {
          for (let from = 0; from < group.length; from += together) {
            const part = group.slice(from, from + together);

            sendDrag(
              part.map(([objectId]) => objectId),
              [],
              nextEdit,
            );
          }

          for (const [objectId] of group) {
            now.dragging.delete(objectId);
          }
        }

        if (places.size === 0) {
          return false;
        }

        if ((now.socket?.bufferedAmount ?? 0) >= dragBufferBytes) {
          return false;
        }

        sendDrag([...places], fields, nextNumber);

        for (const objectId of places) {
          now.dragging.set(objectId, nextNumber);
        }

        return true;
      } catch (cause) {
        report(new Broken("the tab cannot send a drag", { cause }));
        now.socket?.close();
        hangUp(now);

        return false;
      }
    });
  }

  function askForHold(asked: AskedHold): void {
    try {
      send({ case: "hold", value: asked });
    } catch (error) {
      report(new Broken("the tab cannot ask for a hold", { cause: error }));

      if (connection !== undefined) {
        closeToReturn(connection);
        hangUp(connection);
      }
    }
  }

  async function sendNext(now: Connection): Promise<void> {
    await sortWaiters(now);

    const marked = markNext(now);

    if (marked.length > 0) {
      const ready = await keepMarked(now, marked);

      showStates();
      sendMarked(now, ready);
    }
  }

  async function pingLater(now: Connection, numbers: ReadonlySet<number>): Promise<void> {
    await clock.sleep(patience.pingMs, now.over.signal);
    await inTurn(async () => {
      now.late = stillWaiting(now.late.union(numbers));
      ping(now);
    });
  }

  function ping(now: Connection): void {
    const isLate = stillWaiting(now.late.difference(now.asked)).size > 0;

    if (connection === now && !now.isAsking && isLate) {
      now.asked = now.late;
      askServer(now);
    }
  }

  function askServer(now: Connection): void {
    now.isAsking = true;

    try {
      send({ case: "ping", value: {} });
    } catch (error) {
      report(new Broken("the tab cannot ask for an answer", { cause: error }));
      closeToReturn(now);
      hangUp(now);
    }
  }

  function askHost(now: Connection, asks: () => void): void {
    try {
      asks();
    } catch (error) {
      report(new Broken("the tab cannot ask whether the server is there", { cause: error }));
      closeToReturn(now);
      hangUp(now);
    }
  }

  async function askWhenQuiet(now: Connection): Promise<void> {
    now.quiet.abort();

    if (connection !== now) {
      return;
    }

    const quiet = new AbortController();

    now.quiet = quiet;
    await clock.sleep(patience.quietMs, quiet.signal);

    if (quiet.signal.aborted) {
      return;
    }

    if (now.socket?.ask !== undefined) {
      askHost(now, now.socket.ask);
    } else if (!now.isAsking) {
      askServer(now);
    }

    await clock.sleep(patience.answerMs, quiet.signal);

    if (!quiet.signal.aborted) {
      closeToReturn(now);
      hangUp(now);
    }
  }

  const hasSent = (upTo: number): boolean =>
    edits.some(({ edit: { number }, state }) => state === "sent" && number <= upTo);

  const isAsking = ({ questions }: Connection, upTo: number): boolean =>
    unseen.some(
      ({ edit, how }) =>
        how.state === "asked" &&
        edit.number <= upTo &&
        questions.get(replyKey(edit.random, edit.number)) === edit,
    );

  async function waitForAnswers(now: Connection, numbers: ReadonlySet<number>): Promise<void> {
    await now.loaded.promise;

    const isWaiting = () =>
      connection === now && pause === undefined && stillWaiting(numbers).size > 0;

    const isLater = () => [...stillWaiting(numbers)].every((number) => number <= now.later);

    while (isWaiting()) {
      const { parts, told } = now;

      await waitFor(
        now,
        () => isWaiting() && now.parts === parts && (now.told === told || !isLater()),
      );
    }
  }

  async function pauseSending(): Promise<void> {
    const mine = Symbol("pause");

    pause = mine;
    await clock.sleep(patience.trappedMs, stopped.signal);
    await inTurn(async () => {
      if (pause !== mine || stopped.signal.aborted) {
        return;
      }

      pause = undefined;
      announce();

      if (connection !== undefined) {
        connection.onWay = new Set();
      }

      await sendNow();
    });
  }

  async function waitFor(now: Connection, isWaiting: () => boolean): Promise<void> {
    await clock.sleep(patience.answerMs, now.over.signal);

    if (connection === now && isWaiting()) {
      closeToReturn(now);
      hangUp(now);
    }
  }

  async function catchUp(now: Connection): Promise<void> {
    const isBehind = () => connection === now && copy.newest().position < now.newest;

    while (isBehind()) {
      const { position } = copy.newest();
      const { unfinished } = now;

      await waitFor(
        now,
        () =>
          isBehind() &&
          copy.newest().position === position &&
          now.unfinished?.received === unfinished?.received,
      );
    }
  }

  function end(
    { state: _, ...open }: OpenEdit,
    how: Problem | { state: "saved"; position: number },
  ): void {
    const { edit } = open;

    if (how.state === "saved") {
      saved = [
        ...saved,
        { ...namedEdit(edit), original: originalOf(edit), position: how.position, historyId },
      ];
    } else {
      unseen = [...unseen, { ...open, how, historyId }];
    }

    edits = edits.filter((other) => other.edit !== edit);
  }

  function separateRetry(edit: Edit): void {
    notKept = notKept.map((item) =>
      item.retry === edit && item.separateKey !== undefined
        ? {
            key: item.separateKey,
            work: item.work,
            historyId: item.historyId,
            isLost: item.isLost,
            ...(item.content && { content: item.content }),
          }
        : item,
    );
  }

  function endSaved(ended: UnseenEdit, position: number): void {
    const key = keyOf(ended.edit);

    connection?.notInLog.delete(ended.edit);
    unseen = unseen.filter((other) => other !== ended);
    separateRetry(ended.edit);
    notKept = notKept.filter((other) => other.key !== key);
    saved = [
      ...saved,
      { ...namedEdit(ended.edit), original: originalOf(ended.edit), position, historyId },
    ];
  }

  function askForAll(): void {
    for (const each of edits) {
      end(each, { state: "asked" });
    }
  }

  function numberAgain(client: string): void {
    edits = edits.map(({ edit, ...rest }, index) => {
      const numbered = { ...edit, clientId: client, number: index + 1 };
      keys.set(numbered, keyOf(edit));

      return { ...rest, edit: numbered };
    });
    nextNumber = edits.length + 1;
  }

  function takeNewId(now: Connection): void {
    needsNewId = true;
    closeToReturn(now);
    dialAgain(now);
  }

  function askNext(now: Connection): void {
    if (connection !== now || now.state !== "live") {
      return;
    }

    if (now.toAsk.length === 0 && now.questions.size === 0) {
      return;
    }

    const waiting = new Map(now.questions);
    const drafts = new Set<Edit>();

    for (const { edit } of unseen) {
      const key = replyKey(edit.random, edit.number);
      const other = waiting.get(key);

      if (initialOf(edit) !== undefined) {
        drafts.add(edit);
      }

      if (waiting.has(key) && other !== edit) {
        if (other && drafts.has(edit) && initialOf(other) !== undefined) {
          continue;
        }

        waiting.set(key, undefined);

        if (now.questions.has(key)) {
          now.questions.set(key, undefined);
        }
      } else {
        waiting.set(key, edit);
      }
    }

    now.toAsk = now.toAsk.filter((edit) => {
      const first = waiting.get(replyKey(edit.random, edit.number));

      return first === edit || (first !== undefined && drafts.has(edit));
    });

    const free =
      Math.min(places.questions, places.edits - stillWaiting(now.onWay).size) - now.questions.size;

    const later: Array<Edit> = [];
    let left = free;

    for (const edit of now.toAsk) {
      const { number: editNumber, digest: content, madeIn, madeAt: at, random: bytes } = edit;
      const name = replyKey(bytes, editNumber);

      if (left <= 0 || now.questions.has(name)) {
        later.push(edit);
        continue;
      }

      left -= 1;
      now.questions.set(name, edit);
      send({
        case: "question",
        value: { editNumber, digest: content, madeIn, madeAt: at, random: bytes },
      });
    }

    now.toAsk = later;
  }

  async function hearFound(
    now: Connection,
    { editNumber, random: bytes, outcome }: Found,
  ): Promise<void> {
    const name = replyKey(bytes, editNumber);
    const asked = now.questions.get(name);

    now.questions.delete(name);

    if (asked === undefined) {
      return;
    }

    const mine = unseen.find(({ edit }) => edit === asked);

    if (mine === undefined) {
      return;
    }

    if (isUnresolved(mine)) {
      await hearOfOld(mine, outcome);

      return;
    }

    if (mine.how.state === "left" && outcome.case !== "unknown") {
      notKept = notKept.filter(
        ({ retry, separateKey }) => retry !== asked || separateKey !== undefined,
      );
    }

    if ((mine.goesAfter === true || mine.how.state === "left") && outcome.case === "notInLog") {
      now.notInLog.add(mine.edit);
      announce();

      return;
    }

    const how = endOf(mine.how, outcome);

    if (how === mine.how) {
      return;
    }

    if (how.state === "saved") {
      endSaved(mine, how.position);
    } else {
      separateRetry(asked);
      unseen = unseen.map((each) =>
        each === mine ? { ...mine, how, goesAfter: undefined } : each,
      );
    }

    await keepIfPossible();
    showStates();
  }

  async function hearOfOld(mine: UnseenEdit, outcome: Found["outcome"]): Promise<void> {
    const replace = (next: UnseenEdit) => {
      unseen = unseen.map((each) => (each === mine ? next : each));
    };

    if (outcome.case === "cannotTell") {
      replace({ ...mine, isUnknown: true });
    } else if (outcome.case === "refused" && outcome.value.reason === RefusalReason.otherContent) {
      replace({ ...mine, how: { state: "refused", reason: outcome.value.reason } });
    } else {
      return;
    }

    await keepIfPossible();
    showStates();
  }

  function doneAt(work: Work): number | undefined {
    for (const place of copy.all()) {
      const run =
        isRequest(work) && place.historyId === historyId ? place.runs.get(work.target) : undefined;

      if (run !== undefined && run.state.case !== "open" && isDoneBy(work, run)) {
        return run.state.position;
      }
    }

    return undefined;
  }

  function endRequests(run: Run, position: number): void {
    for (const each of edits) {
      if (isDoneBy(workOfEdit(each.edit), run)) {
        end(each, { state: "saved", position });
      }
    }

    const isEnded = ({ work, historyId: its }: { work: Work; historyId: string }) =>
      its === historyId && isDoneBy(work, run);

    const clicks = notKept
      .filter(isEnded)
      .map(({ key, work }) => ({ key, work, position, historyId }));

    const known = new Set(clicks.map(({ key }) => key));

    const sent = unseen
      .filter((each) => !isOld(each))
      .filter(({ edit, historyId: its }) => isEnded({ work: workOfEdit(edit), historyId: its }))
      .map(({ edit }) => ({ ...namedEdit(edit), position, historyId }));

    const keys = new Set([...known, ...sent.map(({ key }) => key)]);

    if (keys.size === 0) {
      return;
    }

    const withClicks = <T extends typeof recorded>(list: T): T => ({
      ...list,
      unseen: list.unseen.filter(({ edit }) => !known.has(keyOf(edit))),
      saved: [...list.saved, ...clicks],
    });

    unseen = unseen.filter(({ edit }) => !keys.has(keyOf(edit)));
    notKept = notKept.filter(({ key }) => !known.has(key));
    saved = [...saved, ...clicks, ...sent.filter(({ key }) => !known.has(key))];
    recorded = withClicks(recorded);
    visible = withClicks(visible);
  }

  async function leaveTo(now: Connection, newcomer: Sender): Promise<void> {
    if (device.startAnew === undefined) {
      report(new Broken("somebody else is signed in, and this device cannot start a new record"));
      now.socket?.close();
      hangUp(now, patience.otherPersonMs);

      return;
    }

    await device.startAnew();
    peopleBefore += 1;
    keeping = [];
    initialByKey.clear();
    [person, clientId, nextNumber] = [undefined, "", 1];
    [edits, unseen, saved, notKept] = [[], [], [], []];
    pause = undefined;
    onDevice = { clientId, historyId, nextNumber, edits, unseen };
    recorded = { edits, unseen, saved, editsIn: historyId };
    sender = newcomer;
    show();
    sender = undefined;
    closeToReturn(now);
    dialAgain(now);
  }

  async function welcome(now: Connection, value: Welcome): Promise<void> {
    if (person !== undefined && person !== personOf(value.you)) {
      await leaveTo(now, value.you);

      return;
    }

    person = personOf(value.you);

    const isOtherClient = clientId !== "" && clientId !== value.clientId;
    const isOtherHistory = historyId !== "" && historyId !== value.historyId;
    reader.welcome(isOtherHistory, value.position);

    if (serverHistory.id !== value.historyId) {
      serverHistory = Object.freeze({ id: value.historyId });
    }

    if (isOtherHistory) {
      announce();
      await copy.follow(value.historyId, value.position);
      saved = [];
      unseen = unseen.map((each) =>
        each.goesAfter === true ? { ...each, goesAfter: undefined } : each,
      );
      askForAll();
    }

    if (isOtherClient) {
      pause = undefined;
      numberAgain(value.clientId);
    }

    needsNewId = false;

    ({ clientId, historyId } = value);
    const named = copy.name(historyId);

    if (named !== undefined) {
      await named;
    }

    sender = value.you;
    unreadUpTo = value.unreadUpTo;
    now.canDragGroups = value.groupDrags !== undefined;
    now.state = "live";
    holds.began();
    now.newest = value.position;
    now.toAsk = worthAsking(unseen);
    void catchUp(now);
    await keepIfPossible();
    show();

    if (value.position <= copy.newest().position) {
      now.loaded.resolve();
    }

    await sendNext(now);
  }

  function settle(kind: KnownKind, position: number): void {
    if (kind.case === "accessEnded") {
      if (kind.value.endsRuns) {
        for (const run of copy.newest().runs.list()) {
          if (run.state.case === "ended" && run.state.position === position) {
            endRequests(run, position);
          }
        }
      }

      return;
    }

    const { clientId: writer, number, digest: stored } = kind.value;

    if (kind.case === "edit") {
      drags?.saved(kind.value, position);
    }

    const ended = unseen.find((each) => !isOld(each) && isSame(each.edit.digest, stored));

    if (ended !== undefined) {
      endSaved(ended, position);
    }

    const mine = edits.find(({ edit }) => isSame(edit.digest, stored));

    if (mine !== undefined) {
      end(mine, { state: "saved", position });
    }

    const isTaken = number >= nextNumber || edits.some(({ edit }) => edit.number === number);

    needsNewId ||= writer === clientId && isTaken;

    const run =
      kind.case === "runEnded" || kind.case === "undo"
        ? copy.newest().runs.get(kind.value.run)
        : undefined;

    if (run !== undefined) {
      endRequests(run, position);
    }
  }

  async function loadEntries(now: Connection, entries: Entries): Promise<void> {
    const before = { edits, unseen, cannotLoad: reader.cannotLoad() };

    copy.load(entries, settle, reader.load);
    reader.loaded(copy.newest().position);

    const isLoaded = copy.newest().position >= now.newest;

    if (isLoaded || edits !== before.edits || unseen !== before.unseen) {
      const ready = await keepMarked(now, markNext(now));

      show();
      sendMarked(now, ready);
    } else if (before.cannotLoad && !reader.cannotLoad()) {
      announce();
    }

    if (isLoaded) {
      now.loaded.resolve();
    }

    if (unseen !== before.unseen) {
      await sendNext(now);
    }

    if (needsNewId && connection === now) {
      takeNewId(now);
    }
  }

  async function loadPart(now: Connection, part: EntryPart): Promise<void> {
    const joined = addPart(now.unfinished, part);

    if (joined === undefined) {
      throw new Broken(`a part of entry ${part.position} does not follow the one before it`);
    }

    now.unfinished = joined;
    now.parts += 1;

    if (joined.received === joined.entry.length) {
      now.unfinished = undefined;
      await loadEntries(now, { after: joined.position - 1, entries: [joined.entry] });
    }
  }

  async function hear(
    now: Connection,
    { clientId: to, editNumber, outcome }: Answer,
    held?: ReadonlyArray<Held>,
  ): Promise<void> {
    const mine = edits.find(({ edit }) => edit.number === editNumber);

    if (to !== clientId) {
      return;
    }

    if (outcome.case === "refused" && outcome.value.reason === RefusalReason.trapped) {
      void pauseSending();
      announce();
    }

    if (mine === undefined) {
      return;
    }

    const work = workOfEdit(mine.edit);
    const run = isRequest(work) ? copy.newest().runs.get(work.target) : undefined;

    if (
      outcome.case === "saved" &&
      outcome.value.position <= copy.newest().position &&
      isInitialWork(work)
    ) {
      end(mine, { state: "saved", position: outcome.value.position });
    } else if (outcome.case === "saved" || isDone(work, outcome, sender, run)) {
      const marked: OpenEdit = { ...mine, state: "saved" };

      if (outcome.case === "saved" && work.kind === "changes") {
        savedAt.set(marked, { historyId, position: outcome.value.position });
      }

      edits = edits.map((each) => (each === mine ? marked : each));
    } else if (outcome.case === "refused" && outcome.value.reason === RefusalReason.numberReused) {
      takeNewId(now);

      return;
    } else if (outcome.case === "forgotten") {
      end(mine, { state: "refused", reason: "not saved" });
    } else if (outcome.case === "refused") {
      end(mine, { state: "refused", reason: outcome.value.reason, ...(held && { held }) });
    } else {
      end(mine, { state: "unknown" });
    }

    const ready = await keepMarked(now, markNext(now));

    show();
    sendMarked(now, ready);
  }

  async function keepNew(
    newest: OpenEdit | UnseenEdit,
    item: Item,
    replaces: string | undefined,
  ): Promise<void> {
    const before = { edits, unseen, saved };

    unseen = unseen.filter(({ edit }) => keyOf(edit) !== replaces);

    if ("how" in newest) {
      unseen = [...unseen, newest];
    } else {
      edits = [...edits, newest];
    }

    saved = saved.filter(({ key }) => key !== replaces);
    nextNumber = newest.edit.number + 1;

    try {
      await keep();
    } catch (error) {
      ({ edits, unseen, saved } = before);
      showKept();
      hearFailure(isBlocked(error));
      void keepLater();
      lost.add(item);
      throw new Broken("the device did not keep the edit", { cause: error });
    }

    keeping = keeping.filter(({ key }) => key !== item.key);
    notKept = notKept.filter(({ key }) => key !== replaces);
    showKept();
  }

  async function sendNow(): Promise<void> {
    const now = connection;

    if (now?.state !== "live") {
      return;
    }

    try {
      await sendNext(now);
    } catch (error) {
      report(new Broken("an edit was not sent", { cause: error }));
      closeToReturn(now);
      hangUp(now);
    }
  }

  function askNow(now: Connection): void {
    try {
      askNext(now);
    } catch (error) {
      report(new Broken("the tab cannot ask for an edit", { cause: error }));
      closeToReturn(now);
      hangUp(now);
    }
  }

  async function obey(now: Connection, kind: OpenServerMessage["kind"]): Promise<void> {
    switch (kind.case) {
      case "welcome":
        [tooOld, isFull] = [undefined, false];
        tookPass(now);
        await welcome(now, kind.value);
        break;
      case "entries":
        await loadEntries(now, kind.value);
        break;
      case "part":
        await loadPart(now, kind.value);
        break;
      case "mark":
        send({ case: "mark", value: kind.value });
        break;
      case "pong":
        now.isAsking = false;
        ping(now);
        break;
      case "later":
        now.later = kind.value.editNumber;
        now.whyLate = whyLateFor(kind.value.reason);
        now.told += 1;
        announce();
        break;
      case "answer":
        await hear(now, kind.value);
        break;
      case "refusedHeld": {
        const { clientId: to, editNumber, held } = kind.value;
        const outcome = { case: "refused", value: { reason: RefusalReason.held } } as const;

        await hear(now, { clientId: to, editNumber, outcome }, held);
        break;
      }

      case "holdGranted":
        holds.granted(kind.value);
        break;
      case "reconnect":
        if (tooOld === "page") {
          now.socket?.close();
        } else {
          closeToReturn(now);
        }

        hangUp(now);
        break;
      case "passWanted":
        void renewPass(now);
        break;
      case "rights":
        mayOnlyLook = !kind.value.canEdit;

        if (mayOnlyLook) {
          now.dragging.clear();
          drags?.stop();
        }

        tookPass(now);
        announce();
        break;
      case "found":
        await hearFound(now, kind.value);
        await sendNext(now);
        break;
      case "drag":
        if (now.state === "live" && kind.value.clientId !== clientId && drags?.hear(kind.value)) {
          announce();
        }

        break;
      case "dragsOver":
        if (drags?.clear()) {
          announce();
        }

        break;
      case "unknown":
        break;
    }

    askNext(now);
  }

  function tookPass({ grant }: Connection): void {
    if (grant !== undefined) {
      passes?.taken(grant);
    }
  }

  async function renewPass(now: Connection): Promise<void> {
    if (passes === undefined || now.grant === undefined) {
      return;
    }

    const grant = await passes.renew(now.grant);

    await inTurn(async () => {
      if (connection !== now || grant === undefined) {
        return;
      }

      now.grant = grant;

      try {
        send({ case: "newPass", value: grant });
      } catch (error) {
        report(new Broken("the tab cannot send its new pass", { cause: error }));
        closeToReturn(now);
        hangUp(now);
      }
    });
  }

  function followAccess(): void {
    if (passes?.state() === "no_access" && connection !== undefined) {
      const last = connection;

      connection = undefined;
      leave(last);
      last.socket?.close();
    }

    announce();
  }

  function learnWhy({ grant }: Connection, reason: ReconnectReason): void {
    if (reason === ReconnectReason.passNeeded && grant !== undefined) {
      passes?.refused(grant);
    }

    isFull = reason === ReconnectReason.full;

    if (reason === ReconnectReason.pageTooOld) {
      tooOld = "page";
    } else if (reason === ReconnectReason.serverTooOld) {
      tooOld = "server";
    }

    announce();
  }

  async function receive(now: Connection, bytes: Uint8Array): Promise<void> {
    try {
      const message = await openServerMessage(bytes);

      if (message.ok && message.value.kind.case === "reconnect") {
        learnWhy(now, message.value.kind.value.reason);
      }

      if (connection !== now) {
        return;
      }

      if (!message.ok) {
        throw new Broken(`a message from the server cannot be read: ${message.refusal.reason}`);
      }

      await obey(now, message.value.kind);
    } catch (error) {
      startOver(error);
    }
  }

  function startOver(cause: unknown): void {
    report(new Broken("the tab starts again from the first entry", { cause }));
    readAgain(hangUp);
  }

  function readAgain(goOn: (last: Connection) => void): void {
    const last = connection;

    copy.restart(historyId);

    if (last !== undefined) {
      closeToReturn(last);
      goOn(last);
    }
  }

  function closeToReturn({ socket }: Connection): void {
    socket?.willReturn?.();
    socket?.close();
  }

  function leave({ over, quiet }: Connection): void {
    over.abort();
    quiet.abort();
    holds.ended();
    drags?.stop();
    drags?.clear();
  }

  function dialAgain(last: Connection): void {
    connection = undefined;
    leave(last);
    announce();
    void inTurn(() => dial());
  }

  function hangUp(now: Connection, pauseMs?: number): void {
    if (connection !== now) {
      return;
    }

    if (now.state === "live" && now.grant) {
      passes?.lost?.(now.grant);
    }

    connection = undefined;
    leave(now);
    announce();
    void dialLater(pauseMs);
  }

  async function dialLater(pauseMs = reader.pause(random())): Promise<void> {
    await clock.sleep(pauseMs, stopped.signal);

    if (!stopped.signal.aborted) {
      await inTurn(() => dial());
    }
  }

  function greet(now: Connection): void {
    if (connection !== now) {
      return;
    }

    const { position } = copy.newest();
    const history = position === 0 ? "" : historyId;

    try {
      send({
        case: "hello",
        value: {
          protocol,
          clientId: needsNewId ? "" : clientId,
          historyId: history,
          position,
          pass: now.grant?.pass ?? "",
          page,
          groupDrags: drags ? {} : undefined,
        },
      });
    } catch (error) {
      report(new Broken("the tab cannot say hello", { cause: error }));
      closeToReturn(now);
      hangUp(now);
    }
  }

  async function waitForPass({ next }: Passes): Promise<void> {
    if (isWaitingForPass) {
      return;
    }

    isWaitingForPass = true;

    const grant = await next();

    isWaitingForPass = false;

    if (grant !== undefined) {
      await inTurn(() => dial(grant));
    }
  }

  async function dial(fresh?: Grant): Promise<void> {
    if (tooOld === "page") {
      return;
    }

    if (connection !== undefined) {
      return;
    }

    const grant = fresh ?? passes?.held();

    if (passes !== undefined && grant === undefined) {
      void waitForPass(passes);

      return;
    }

    try {
      if (copy.lacksCore()) {
        await copy.openCore();
      }
    } catch (error) {
      report(new Broken("there is no new core", { cause: error }));
      void dialLater();

      return;
    }

    if (stopped.signal.aborted || passes?.state() === "no_access") {
      return;
    }

    const now: Connection = {
      ...{ socket: undefined, grant },
      state: "hello",
      newest: 0,
      loaded: Promise.withResolvers(),
      ...{ onWay: new Set(), late: new Set(), asked: new Set(), isAsking: false },
      ...{ toAsk: [], questions: new Map(), notInLog: new WeakSet() },
      dragging: new Map(),
      canDragGroups: false,
      ...{ unfinished: undefined, parts: 0, later: 0, whyLate: "too_fast", told: 0 },
      ...{ quiet: new AbortController(), over: new AbortController() },
    };

    connection = now;

    try {
      now.socket = connect({
        opened: () => {
          void inTurn(async () => {
            greet(now);
          });
        },
        answered: () => {
          void askWhenQuiet(now);
        },
        received: (bytes) => {
          void askWhenQuiet(now);
          void inTurn(() => receive(now, bytes));
        },
        closed: () => {
          hangUp(now);
        },
      });
    } catch (error) {
      report(new Broken("the tab cannot connect", { cause: error }));
      hangUp(now);

      return;
    }

    void waitFor(now, () => now.state === "hello");
    announce();
  }

  const leavePasses = passes?.subscribe(followAccess);

  await inTurn(() => dial());

  function access(): Picture["access"] {
    if (passes?.state() === "no_access") {
      return "no_access";
    }

    if (connection === undefined) {
      return passes?.state() === "away" ? "no_pass" : undefined;
    }

    return mayOnlyLook && connection.state === "live" ? "view_only" : undefined;
  }

  function connectionState(): Picture["connection"] {
    if (connection === undefined) {
      return "offline";
    }

    return connection.state === "live" && !copy.isLoading() && visible.position >= connection.newest
      ? "live"
      : "hello";
  }

  const isFromBefore = (its: string, work: Work): boolean =>
    historyId !== "" && its !== historyId && (its !== "" || isRequest(work));

  const checking = (each: UnseenEdit) =>
    each.how.state === "left" && !each.goesAfter && !connection?.notInLog.has(each.edit);

  function listAll(): Array<Item> {
    const hidden = new Set([
      ...keeping.map(({ replaces }) => replaces),
      ...notKept.map(({ key }) => key),
    ]);

    return [
      ...visible.unseen
        .map((each): Item => {
          const { edit, how, historyId: its } = each;
          const before = isFromBefore(its, workOfEdit(edit));

          if (each.goesAfter === true && !isOld(each)) {
            const step = how.state === "asked" ? "sent" : "kept";

            return { ...namedEdit(edit), state: "waiting", step, isHeldBack: true };
          }

          if (how.state !== "asked") {
            return {
              ...{ ...namedEdit(edit), ...how, isFromBefore: before },
              ...(checking(each) && { isChecking: true }),
              ...(isOld(each) && { old: "ended" }),
            };
          }

          return isUnresolved(each)
            ? { ...namedEdit(edit), state: "unknown", isFromBefore: before, old: "unproven" }
            : { ...namedEdit(edit), state: "waiting", step: "sent" };
        })
        .filter(({ key }) => !hidden.has(key)),
      ...notKept
        .filter(({ key }) => keeping.every(({ replaces }) => replaces !== key))
        .map(({ key, work, historyId: its, retry }): Item => {
          return {
            ...{ key, work, state: "refused", reason: "not kept" },
            ...(unseen.some((each) => each.edit === retry && checking(each)) && {
              isChecking: true,
            }),
            isFromBefore: isFromBefore(its, work),
          };
        }),
      ...visible.saved
        .map(({ key, work, position }): Item => ({ key, work, state: "saved", position }))
        .filter(({ key }) => !hidden.has(key)),
      ...visible.edits.map((each) => itemOf(each, initialOf(each.edit))),
      ...keeping,
    ];
  }

  async function forget(key: string): Promise<void> {
    const isOther = isNot(key);

    if (saved.some((item) => item.key === key)) {
      dismissed = new Set([...dismissed, key]);
    }

    saved = saved.filter((item) => item.key !== key);
    recorded = { ...recorded, saved: recorded.saved.filter((item) => item.key !== key) };

    const removing = unseen.find(({ edit }) => keyOf(edit) === key);

    if (!removing) {
      notKept = notKept.filter((item) => item.key !== key);
      showStates();

      return;
    }

    notKept = notKept.filter((item) => item.key !== key || item.separateKey !== undefined);
    const checked = connection?.notInLog;
    const wasAbsent = checked?.delete(removing.edit);

    if (wasAbsent) {
      announce();
    }

    try {
      await putAside(unseen.filter(isOther), undefined, key);
    } catch (error) {
      if (wasAbsent) {
        checked?.add(removing.edit);
      }

      showStates();
      throw error;
    }
  }

  async function findDone(item: Item & { work: Request }, replaces: string | undefined) {
    const waiters = unseen.filter(({ goesAfter }) => goesAfter === true);

    const same = [...edits, ...waiters].find(({ edit }) => isSameRequest(workOf(edit), item.work));
    const position = doneAt(item.work);

    if (same === undefined && position === undefined) {
      return undefined;
    }

    if (replaces !== undefined) {
      await forget(replaces);
    }

    keeping = keeping.filter(({ key }) => key !== item.key);

    if (position !== undefined) {
      saved = [...saved, { key: item.key, work: item.work, position, historyId }];
      recorded = { ...recorded, saved };
    }

    showStates();

    return same === undefined ? item.key : keyOf(same.edit);
  }

  function resumeOriginal(item: Item, original: UnseenEdit): string {
    if (changed.has(item)) {
      throw new Broken(
        unseen.includes(original)
          ? "the closed-tab edit has not been confirmed absent"
          : "the original edit was answered first, so its changed retry was not sent",
      );
    }

    const key = keyOf(original.edit);
    keeping = keeping.filter((other) => other.key !== item.key);
    announce();

    if (!listAll().some((each) => each.key === key)) {
      throw new Broken("there is no such edit to replace");
    }

    return key;
  }

  async function take(
    item: Item,
    work: Work,
    replaces: string | undefined,
    clickedIn: string,
    clickedAt: number,
    runOf: string | undefined,
    chosen: UnseenEdit | undefined,
  ): Promise<string> {
    const { key } = item;
    const by = sender;

    if (by === undefined) {
      throw new Broken("the canvas has not loaded yet");
    }

    const isKnown =
      edits.some(({ edit }) => keyOf(edit) === replaces) ||
      unseen.some(({ edit, goesAfter }) => goesAfter && keyOf(edit) === replaces) ||
      saved.some((each) => each.key === replaces);

    if (replaces !== undefined && isKnown) {
      if (changed.has(item)) {
        throw new Broken("the original edit was answered first, so its changed retry was not sent");
      }

      keeping = keeping.filter((other) => other.key !== key);
      notKept = notKept.filter((other) => other.key !== replaces);
      showStates();

      return replaces;
    }

    if (isRequest(work)) {
      if (clickedIn !== historyId) {
        throw new Broken("the canvas was restored after the click, so this can mean another run");
      }

      const done = await findDone({ ...item, key, work }, replaces);

      if (done !== undefined) {
        return done;
      }

      if (work.kind === "undo") {
        await checkUndo();
      }
    }

    const asked = contentOf(work, clickedIn, runOf);
    const last = unseen.find(({ edit }) => keyOf(edit) === replaces) ?? chosen;
    const again = last?.how.state === "unknown" ? undefined : last?.edit;
    const same = again && (await signed(asked, again));
    const initial = work.kind === "changes" ? work.initial : undefined;

    const name =
      initial ??
      (work.kind === "changes"
        ? {
            madeIn: clickedIn,
            madeAt: clickedIn === historyId ? madeAt() : clickedAt,
            random: newName(),
          }
        : { madeIn: historyId, madeAt: madeAt(), random: newName() });

    const repeatsOriginal =
      again !== undefined && same !== undefined && isSame(same.digest, again.digest);

    const content = repeatsOriginal ? same : await signed(asked, name);

    if (chosen && checking(chosen)) {
      return resumeOriginal(item, chosen);
    }

    const edit = { clientId, number: nextNumber, ...content };

    if (initial !== undefined) {
      const initialName = { madeIn: edit.madeIn, madeAt: 0, random: edit.random } as const;

      initialByKey.set(keyOf(edit), initialName);
    }

    const origin = initial?.madeIn ?? clickedIn;

    if (
      work.kind === "changes" &&
      (replaces === undefined || initial !== undefined) &&
      origin !== historyId
    ) {
      nextNumber = edit.number + 1;
      const rest = replaces === undefined ? unseen : unseen.filter(isNot(replaces));

      try {
        await putAside([...rest, { edit, how: { state: "asked" }, historyId: origin }]);
      } catch (error) {
        if (chosen?.how.state === "left" && !chosen.goesAfter) {
          lost.add(item);
        }

        throw error;
      }

      keeping = keeping.filter((other) => other.key !== item.key);
      notKept = notKept.filter((other) => other.key !== replaces);
      announce();

      if (connection?.state === "live") {
        connection.toAsk = [...connection.toAsk, edit];
        askNow(connection);
      }

      return keyOf(edit);
    }

    const mark = work.kind === "undo" ? { undoMeans: undoMeaning } : {};

    const waits = isStartOrUndo({ edit }) && (mustWait() || unseen.some((each) => each.goesAfter));

    const newest = waits
      ? ({ edit, ...mark, how: { state: "left" }, historyId, goesAfter: true } as const)
      : ({ edit, ...mark, state: "open" } as const);

    try {
      copy.preview(
        by,
        [...edits, ...("how" in newest ? [] : [newest])].map(({ edit }) => edit),
      );
    } catch (error) {
      if (!copy.isLoading() && Error.isError(error) && error.name === "CoreTrapped") {
        startOver(error);

        if (repeatsOriginal && chosen && checking(chosen)) {
          return resumeOriginal(item, chosen);
        }
      }

      throw new Broken("the core does not take the edit", { cause: error });
    }

    await keepNew(newest, item, replaces);
    keptDrop(edit);
    await sendNow();

    return keyOf(edit);
  }

  async function signed(asked: Content, { madeIn, madeAt: at, random: bytes }: EditName) {
    const all = { ...asked, madeIn, madeAt: at, random: bytes };
    const content = encodeEditContent(all);

    if (!content.ok) {
      throw new InvalidContent(`the change is not allowed: ${content.refusal.field}`);
    }

    return { ...all, digest: await digest(content.bytes) };
  }

  async function putAside(
    aside: ReadonlyArray<UnseenEdit>,
    closed?: ClosedRecord,
    dropped?: string,
  ): Promise<void> {
    const before = unseen;

    unseen = aside;

    try {
      await keep(closed);
    } catch (error) {
      unseen = before;
      throw new Broken("the device did not take the change of the list", { cause: error });
    }

    if (dropped !== undefined) {
      notKept = notKept.filter((item) => item.key !== dropped);
    }

    showStates();
  }

  return {
    announce,
    picture: () => ({
      connection: connectionState(),
      isWelcome: connection?.state === "live",
      isStuck: copy.failures() >= patience.coreTries,
      cannotLoad: reader.cannotLoad(),
      ...{ tooOld, isFull, access: access() },
      whyLate:
        connection !== undefined &&
        (hasSent(connection.later) || isAsking(connection, connection.later))
          ? connection.whyLate
          : null,
      isPaused: pause !== undefined,
      noDevice: isKeepingLater ? (isHeldUp ? "blocked" : "full") : null,
      unreadUpTo,
      you: sender,
      objects: copy.objects,
      list: listAll(),
      runs: visible.runs,
    }),
    confirmed: copy.confirmed,
    history: () => historyId,
    announced: () => serverHistory,
    savedIn: (key) => visible.saved.find((item) => item.key === key)?.historyId ?? visible.editsIn,
    initialName: (madeIn) => initialNameFor(madeIn),
    hold: holds.hold,
    drag,
    add: async (work, replaces, began) => {
      const runOf = began === undefined ? undefined : serverHistory.id;

      const requireHistory = () => {
        if (began !== undefined && began !== serverHistory && began !== serverHistory.id) {
          throw new RunIsOver("the run began before the canvas was restored");
        }
      };

      requireOpen();
      requireHistory();

      if (unseen.some((each) => keyOf(each.edit) === replaces && isOld(each))) {
        throw new Broken("an undo of another version is never sent again");
      }

      if (isRequest(work)) {
        const old = listAll().find((item) => item.key === replaces);

        if (old !== undefined && "isFromBefore" in old && old.isFromBefore) {
          throw new Broken(`${old.key} is from before the restore, and can mean another run now`);
        }

        if (visible.runs.every(({ number }) => number !== work.target)) {
          throw new Broken(`the canvas has no run ${work.target}`);
        }
      }

      const key = `new/${(lastKey += 1)}`;
      const item = { key, work, state: "waiting", step: "keeping", replaces } as const;
      const clickedIn = isRequest(work) ? visible.historyId : historyId;
      const clickedAt = madeAt();
      const clickedAfter = peopleBefore;

      const chosen =
        replaces === undefined
          ? undefined
          : recorded.unseen.find(({ edit }) => keyOf(edit) === replaces);

      const original =
        chosen?.edit ??
        (replaces === undefined
          ? undefined
          : recorded.saved.find((each) => each.key === replaces)?.original);

      const left = chosen?.how.state === "left" && !chosen.goesAfter ? chosen : undefined;

      if (replaces !== undefined && !listAll().some((each) => each.key === replaces)) {
        throw new Broken("there is no such edit to replace");
      }

      const lookupExpired = (original: UnseenEdit) =>
        checking(original) || !unseen.includes(original);

      if (left && lookupExpired(left)) {
        throw new Broken("the closed-tab edit has not been confirmed absent");
      }

      const preparation = preparations.get(work);
      let current = work;
      let content: Uint8Array | undefined;

      keeping = [...keeping, item];
      announce();

      try {
        return await inTurn(async () => {
          if (clickedAfter !== peopleBefore) {
            throw new Broken("somebody else uses this tab now");
          }

          requireHistory();

          if (runOf !== undefined && runOf !== historyId) {
            throw new RunIsOver("the restored canvas did not open, so no run can begin in it yet");
          }

          if (original !== undefined && work.kind === "changes") {
            changed.add(item);

            const { digest: next } = await signed(contentOf(work, clickedIn, runOf), original);

            if (isSame(next, original.digest)) {
              changed.delete(item);
            } else {
              content = next;
            }
          }

          if (left && lookupExpired(left)) {
            return resumeOriginal(item, left);
          }

          if (preparation !== undefined) {
            current = await preparation();

            if (current !== work) {
              keeping = keeping.map((other) =>
                other.key === key ? { ...other, work: current } : other,
              );
            }

            announce();
          }

          return take(item, current, replaces, clickedIn, clickedAt, runOf, chosen);
        });
      } catch (error) {
        if (clickedAfter !== peopleBefore) {
          throw error;
        }

        const isSeparate = changed.has(item) && (!left || !unseen.includes(left));
        const failed = isSeparate ? key : (replaces ?? key);

        keeping = keeping.filter((other) => other.key !== key);

        const isOnlyOriginal = changed.has(item)
          ? Error.isError(error) && "invalidContent" in error
          : left !== undefined && !lost.has(item);

        if (isOnlyOriginal || (Error.isError(error) && error.name === "RunIsOver")) {
          announce();
          throw error;
        }

        const earlier = notKept.filter(
          (other) => isSeparate && content && other.content && isSame(other.content, content),
        );

        const isLost = lost.has(item) && (!left || changed.has(item));

        notKept = [
          ...notKept.filter((other) => other.key !== failed && !earlier.includes(other)),
          {
            ...{ key: failed, work: withHistory(current, runOf) },
            ...{ historyId: clickedIn, isLost: isLost || earlier.some((other) => other.isLost) },
            ...(content && { content }),
            ...(left && !isSeparate && { retry: left.edit }),
            ...(left && !isSeparate && changed.has(item) && { separateKey: key }),
          },
        ];

        if (left && connection?.notInLog.delete(left.edit)) {
          connection.toAsk = [...connection.toAsk, left.edit];
          askNow(connection);
        }

        announce();
        throw error;
      }
    },
    seen: (key) => {
      const clicked = notKept.find((item) => item.key === key);

      return inOpenTurn(async () => {
        const target =
          clicked?.separateKey !== undefined && !notKept.includes(clicked)
            ? clicked.separateKey
            : key;

        if (listAll().some((item) => item.key === target)) {
          await forget(target);
          await sendNow();
        }
      });
    },
    isHolding,
    goOn: () => inOpenTurn(sendNow),
    adopt: (more, closed, theirs) =>
      inOpenTurn(async () => {
        if (theirs !== person) {
          throw new Broken("somebody else uses this tab now");
        }

        distinguish([...edits, ...unseen], more);

        const known = new Set(
          [...edits, ...unseen].map(({ edit }) => keyOf(edit)).concat(saved.map(({ key }) => key)),
        );

        const added = more
          .filter(({ edit }) => !known.has(keyOf(edit)))
          .map((each) =>
            each.goesAfter && each.historyId !== historyId
              ? { ...each, goesAfter: undefined }
              : each,
          );

        for (const each of added) {
          const name = await initialNameOf(each.edit);

          if (name !== undefined) {
            initialByKey.set(keyOf(each.edit), name);
          }
        }

        await putAside([...unseen, ...added], closed);

        if (added.some(({ edit }) => isRequest(workOfEdit(edit))) && copy.newest().position > 0) {
          readAgain(dialAgain);
        } else if (connection?.state === "live") {
          connection.toAsk = [...connection.toAsk, ...worthAsking(added)];
          askNow(connection);
        }
      }),
    close: async () => {
      if (stopped.signal.aborted) {
        await turns;

        return;
      }

      stopped.abort();
      leavePasses?.();

      const last = connection;

      connection = undefined;

      if (last !== undefined) {
        leave(last);
      }

      last?.socket?.close();
      await turns;
      copy.close();

      const { length } = notKept.filter(({ isLost }) => isLost);

      if (length > 0) {
        report(new Broken(`the canvas is closed, and the device did not keep ${length} changes`));
      }
    },
  };
}
