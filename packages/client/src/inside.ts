import type { AnyCanvas, NodeId } from "@sanguine.build/core/define";
import type { Sender } from "@sanguine.build/proto/v1";

import { withoutClosedTabs } from "./arrivals.ts";
import type { EditResult, OpenCanvas } from "./canvas.ts";
import { type Client, type Difference, openClient, type Tab } from "./client.ts";
import { newEdits, type Unsaved, type WriteResult } from "./edits.ts";
import type { Hold } from "./holds.ts";
import type { Copies } from "./shared.ts";
import { newNodes } from "./nodes.ts";
import { type ClosedTabs, openPage, type PagePicture } from "./page.ts";
import { newRunList, type Run } from "./run-list.ts";
import { newSeen } from "./seen.ts";

export type { Unsaved, UnsavedWork, WriteResult } from "./edits.ts";

export type { Hold } from "./holds.ts";

export { openPasses } from "./passes.ts";

export { type Copies, openCopies } from "./shared.ts";

export type { Kept, Run } from "./run-list.ts";

export type SaveState = {
  /** `on_this_device`: the device has it, and it goes to the server later. */
  readonly state: "saved" | "saving" | "on_this_device";
  /**
   * Edits that the server has not answered yet. An edit that a closed tab sent counts until this page
   * has taken over how it ended, also when it was refused. Work of a closed tab that is not on the list
   * yet counts as one more. It is 0 only when the state is `saved`.
   */
  readonly waiting: number;
  /**
   * Why nothing can be saved now, also when nothing waits. `loading`: there is a connection, and what
   * was saved before is still on its way. Edits are saved meanwhile. `cannot_load`: a saved change
   * stops this page. It tries again by itself. `page_too_old`: the page stopped trying, so ask the person to reload
   * it. A reload loses what the device does not have: while the state is `saving`, and each unsaved
   * work with `isOnDevice: false`. `too_many_people`: nobody else fits on this canvas, and the page goes
   * on trying until a place is free. `too_fast`: the server has the edits and saves them later, because
   * this person or their agents save more than everybody can follow. `server_quiet`: the server has the
   * edits and does not know if the canvas is still its own, so it saves them later or another server
   * does. `read_only`: a saved change cannot be read, so nobody can save until the operator has
   * repaired the canvas. A page hears it as soon as it has loaded, also when nothing waits. `storage_full`:
   * the server has no space left, and it saves the edits by itself when there is some. `needs_snapshot`: the server has to save a copy of the
   * canvas first, and then it saves the edits by itself. `device_full`: the browser takes
   * nothing more, so what it lacks waits on this page. The page tries again by itself. `device_blocked`:
   * the same, because another tab of the canvas stands still and keeps this one out. `no_pass`: the app
   * gives no pass now, and the page asks again by itself. `no_access`: the app says that this person may
   * not come in, and only a reload asks again. `view_only`: the server saves nothing of this person. Only
   * the first of these reasons that holds is given: no connection, then the rights, then the device, then
   * the rest.
   */
  readonly why:
    | "offline"
    | "loading"
    | "cannot_load"
    | "paused"
    | "page_too_old"
    | "too_many_people"
    | "no_pass"
    | "no_access"
    | "view_only"
    | "too_many_unsaved"
    | "too_fast"
    | "server_quiet"
    | "read_only"
    | "storage_full"
    | "needs_snapshot"
    | "device_full"
    | "device_blocked"
    | null;
  /**
   * A closed tab left changes that this version cannot read. They stay on the device as they are and
   * count in nothing else here, so say it also when the state is `saved`.
   */
  readonly hasUnreadable: boolean;
  /**
   * This page shows an older state: newer changes are saved, and nobody can show them until the operator
   * has repaired the canvas (`read_only`). It stays true while the page has no connection.
   */
  readonly isOlder: boolean;
};

export type LiveCanvas<C extends AnyCanvas> = OpenCanvas<C> & {
  /** Create the initial nodes as one shared edit. Every page must give the same creates in order. */
  readonly initialize: OpenCanvas<C>["edit"];
  /**
   * Resolves once everything that was saved is there. Before that, an empty list says nothing. Without
   * a network it waits on. Closing the canvas ends the wait, and then it rejects. An app that never
   * waits for it needs no handler.
   */
  readonly loaded: Promise<void>;
  /** Calls the listener after each change of what this canvas answers, until the canvas is closed. */
  readonly subscribe: (listener: (difference: Difference) => void) => () => void;
  /** Stays the same value while nothing of it changes. */
  readonly saveState: () => SaveState;
  /** What was not saved and needs a person. Stays the same value while nothing of it changes. */
  readonly unsaved: () => ReadonlyArray<Unsaved>;
  /**
   * Stops the run of an agent for good. Nothing more of it is saved once this is `saved`. What it has
   * saved before stays. A number refers to the displayed history when you read `stop`. After a
   * restore, choose a run again: the same number can now name another run.
   */
  readonly stop: (run: number) => Promise<WriteResult>;
  /**
   * Puts back every field that the run changed and nobody else changed later, and stops the run. What
   * stayed is in `kept` of that run. Nobody can take an undo back. It is refused when `canUndo` of the
   * run has become false since the page showed it. Like `stop`, a saved `undo` function keeps the
   * history it came from. A new call to `canvas.undo(number)` uses the history on display now.
   */
  readonly undo: (run: number) => Promise<WriteResult>;
  /**
   * Who this page is for the server, or `null` until the server has said it. Compare its `id` with
   * `person` and `by` of a run. Stays the same value until somebody else is here.
   */
  readonly you: () => Sender | null;
  /**
   * Keeps agents away from these nodes while a person moves or changes them. It never waits and never
   * fails, and no edit of a person needs it. A tab that nobody sees lets go, and holds them again when
   * it is back in sight. `subscribe` hears when `isGranted` changes.
   */
  readonly hold: (nodes: ReadonlyArray<NodeId>) => Hold;
  /** Every run of an agent, newest first. Stays the same value until one of them changes. */
  readonly runs: () => ReadonlyArray<Run<C>>;
  /** Forgets one of them. */
  readonly drop: (id: string) => Promise<void>;
  /**
   * Saves one of them as a new edit. Show its `next` first: it can be saved already. The answer has
   * each node once, also when several changes were for the same one.
   */
  readonly sendAgain: (
    id: string,
  ) => Promise<EditResult<ReadonlyArray<{ readonly id: string; readonly type: string } | null>>>;
};

type FromClosedTabs =
  | "hasMore"
  | "isClosedTabPaused"
  | "isClosedTabTooLarge"
  | "isClosedTabUnreadable"
  | "mayUndo";

type Shown = Pick<
  Client,
  "add" | "seen" | "confirmed" | "history" | "announced" | "initialName" | "hold"
> & {
  readonly picture: () => Omit<PagePicture, FromClosedTabs> &
    Partial<Pick<PagePicture, FromClosedTabs>>;
  readonly close: () => Promise<void>;
};

type InRun<C extends AnyCanvas> = {
  readonly number: number;
  readonly history: string;
  readonly canvas: OpenCanvas<C>;
  readonly stopped: AbortSignal;
  readonly wasRestored: () => boolean;
  readonly end: (reason: "finished" | "stopped" | "failed") => Promise<void>;
};

const isSameSender = (one: Sender | null, other: Sender | null): boolean =>
  one?.id === other?.id && one?.agent?.personId === other?.agent?.personId;

type Inside = {
  readonly target: ((id: string) => { type: string; revision: number } | undefined) | undefined;
  readonly edits: ReturnType<typeof newEdits>;
  readonly history: Client["announced"];
  readonly shownHistory: () => string;
  readonly shows: () => number;
  readonly isReadOnly: () => boolean;
  readonly objects: () => PagePicture["objects"];
};

const insides = new WeakMap<object, Inside>();

/** Only use the shared ledger when this reader has caught up with the room. */
export function reviewState(canvas: object) {
  const inside = insides.get(canvas);

  if (!inside) {
    throw new Error("Only an open canvas has a review position");
  }

  return { position: inside.shows(), target: inside.target };
}

/** Who wrote this field last. */
export function writerOf(canvas: object, id: string, field: string): string | undefined {
  const object = insides.get(canvas)?.objects().get(id);

  return object?.fields.find(({ name }) => name === field)?.writer.id;
}

/**
 * `now`: the history that the server named last. `shown`: the one that the runs and nodes are from. They
 * differ from the moment that the server tells of a restore until the canvas shows it.
 */
export function historyOf(canvas: object): { readonly now: string; readonly shown: string } {
  const inside = insides.get(canvas);

  if (inside === undefined) {
    throw new Error("only the canvas that openOn gave has a history");
  }

  return { now: inside.history().id, shown: inside.shownHistory() };
}

const whyOver = {
  undone: "the run was undone",
  stopped: "the run was stopped",
  read_only: "the run was stopped, because the canvas can only be read now",
  restored: "the run was stopped, because the canvas was restored",
};

/**
 * Resolves when the start is saved. Rejects when it was not, and then no run began. It rejects
 * at once on a canvas that can only be read (R4). When that begins while the start is on its way, it
 * waits until the start has an answer, ends that run as `failed`, and rejects then. A restore
 * stops the run even if the start is still there, and the run cannot read the new history (E11).
 */
export async function startRun<C extends AnyCanvas>(
  canvas: LiveCanvas<C>,
  { name, plannedObjects = 0 }: { readonly name: string; readonly plannedObjects?: number },
): Promise<InRun<C>> {
  const inside = insides.get(canvas);

  if (inside === undefined) {
    throw new Error("a run needs the canvas that openOn gave");
  }

  const { edits, history, shows, isReadOnly } = inside;
  const seen = newSeen();

  const endOf = async (
    run: number | undefined,
    runOf: string,
    reason: "finished" | "stopped" | "failed",
  ): Promise<void> => {
    if (run !== undefined) {
      await edits.request({ kind: "end", target: run, reason, run, countsIn: runOf }, runOf);
    }
  };

  const notNow = () =>
    new Error(
      canvas.saveState().isOlder
        ? "This canvas shows an older state and can only be read. Newer changes are saved, but they are missing here. Do not decide anything from it."
        : "This canvas can only be read right now, so no run can start.",
    );

  await canvas.loaded;

  if (isReadOnly()) {
    throw notNow();
  }

  let wasReadOnly = false;

  const unwatch = canvas.subscribe(() => {
    wasReadOnly ||= isReadOnly();
  });

  const begin = history();
  const runOf = begin.id;
  const wasRestored = () => history() !== begin;

  const number = await edits
    .request({ kind: "start", name, plannedObjects }, runOf)
    .finally(unwatch);

  if (!wasRestored() && (wasReadOnly || isReadOnly())) {
    await endOf(number, runOf, "failed").catch(() => {});

    if (!wasRestored()) {
      throw notNow();
    }
  }

  if (number === undefined) {
    throw new Error("the start of a run is saved, but has no position");
  }

  const stopped = new AbortController();
  let over: keyof typeof whyOver | undefined;
  let ending = 0;

  const edit = edits.editIn({ run: number, runOf, seen, wasRestored });

  const stop = (why: keyof typeof whyOver) => {
    over = why;
    unsubscribe();
    stopped.abort(why);
  };

  const noticeRestore = () => {
    if (over === undefined && wasRestored()) {
      stop("restored");
    }
  };

  const look = () => {
    noticeRestore();

    if (over !== undefined || ending > 0) {
      return;
    }

    const state = canvas.runs().find((run) => run.number === number)?.state;

    if (state !== undefined && state.case !== "open") {
      stop(state.case === "undone" ? "undone" : "stopped");
    } else if (isReadOnly()) {
      stop("read_only");
    }
  };

  const unsubscribe = canvas.subscribe(look);

  look();

  const requireHistory = () => {
    noticeRestore();

    if (wasRestored() || inside.shownHistory() !== runOf) {
      throw new Error(whyOver.restored);
    }
  };

  return {
    wasRestored,
    ...{ number, history: runOf, stopped: stopped.signal },
    canvas: {
      canvas: canvas.canvas,
      id: canvas.id,
      [Symbol.asyncDispose]: canvas[Symbol.asyncDispose],
      leftOut: (type) => {
        requireHistory();

        return canvas.leftOut(type);
      },
      get: (type, id) => {
        requireHistory();

        const node = canvas.get(type, id);

        if (node !== undefined) {
          seen.one(id, shows());
        }

        return node;
      },
      list: (type, where) => {
        requireHistory();

        const nodes = canvas.list(type);

        if (where === undefined) {
          seen.all(type.name, nodes, shows());

          return nodes;
        }

        const found = nodes.filter(where);

        found.forEach(({ id }) => seen.one(id, shows()));

        return found;
      },
      edit: (changes) => {
        noticeRestore();

        if (over === undefined || over === "restored") {
          return edit(changes);
        }

        const late = Promise.reject(new Error(whyOver[over]));

        late.catch(() => {});

        return late;
      },
    },
    end: async (reason) => {
      noticeRestore();

      if (wasRestored()) {
        throw new Error(whyOver.restored);
      }

      ending += 1;

      try {
        await endOf(number, runOf, reason);
        unsubscribe();
        noticeRestore();
      } catch (error) {
        ending -= 1;
        look();
        throw error;
      }
    },
  };
}

const isSame = (one: SaveState, other: SaveState): boolean =>
  one.state === other.state &&
  one.waiting === other.waiting &&
  one.why === other.why &&
  one.hasUnreadable === other.hasUnreadable &&
  one.isOlder === other.isOlder;

function readSaveState({ picture, confirmed }: Shown, isFull: boolean): SaveState {
  const now = picture();

  const { connection, isPaused, isClosedTabPaused, isClosedTabTooLarge, hasMore, list } = now;

  const steps = list.flatMap((item) => (item.state === "waiting" ? [item.step] : []));
  const waiting = steps.length + (hasMore === true ? 1 : 0);
  const isPausing = isPaused || isClosedTabPaused === true;
  const isViewOnly = now.access === "view_only";
  const whyNoPass = isViewOnly ? undefined : now.access;
  const isWelcome = now.isWelcome && !now.cannotLoad;
  const whyAway = now.cannotLoad ? "cannot_load" : "offline";
  const whyNotYet = whyNoPass ?? (now.isFull === true ? "too_many_people" : whyAway);
  const whyNot = now.tooOld === "page" ? "page_too_old" : whyNotYet;
  const stopped = isWelcome ? (isPausing ? "paused" : null) : whyNot;
  const whyLittle = isViewOnly ? "view_only" : null;
  const unready = stopped ?? (connection === "live" ? whyLittle : "loading");
  const isTooMuch = isClosedTabTooLarge === true || isFull;
  const whyNoDevice = now.noDevice && (`device_${now.noDevice}` as const);
  const whyRest = isTooMuch ? "too_many_unsaved" : now.whyLate;
  const why = unready ?? whyNoDevice ?? (now.unreadUpTo > 0 ? "read_only" : whyRest);
  const isUnsent = now.noDevice !== null && steps.every((step) => step !== "sent");

  const isHeldBack =
    stopped !== null || isUnsent || (isClosedTabTooLarge === true && steps.length === 0);

  const isOnDevice = !steps.includes("keeping");
  const hasUnreadable = now.isClosedTabUnreadable === true;

  const isOlder = now.unreadUpTo > confirmed().position;

  if (waiting === 0) {
    return { state: "saved", waiting: 0, why, hasUnreadable, isOlder };
  }

  return {
    state: isHeldBack && isOnDevice ? "on_this_device" : "saving",
    waiting,
    why,
    hasUnreadable,
    isOlder,
  };
}

/**
 * Opens one canvas. With `closedTabs` it also takes over what closed tabs left on this device. With
 * `copies` it shares one copy of the canvas with everybody who opens it with the same `copies`.
 */
export async function openOn<C extends AnyCanvas>(
  canvas: C,
  id: string,
  given: Tab &
    (
      | { readonly closedTabs?: ClosedTabs; readonly copies?: undefined }
      | { readonly closedTabs?: undefined; readonly copies: Copies<C> }
    ),
): Promise<LiveCanvas<C>> {
  const seat = given.copies?.seat();
  const tab = { ...given, joinCopy: seat?.joinCopy };
  const { closedTabs, report } = tab;
  const nodes = seat?.nodes ?? newNodes(canvas);
  const readRuns = newRunList(canvas);
  const loaded = Promise.withResolvers<void>();
  const listeners = new Set<{ readonly hear: (difference: Difference) => void }>();
  let shows = 0;
  let opened: { client: Shown; edits: ReturnType<typeof newEdits> } | null = null;

  loaded.promise.catch(() => {});

  function follow({ picture }: Shown, ids: Iterable<string>): void {
    const { objects, connection } = picture();

    nodes.follow(objects, ids);

    if (connection === "live") {
      loaded.resolve();
    }
  }

  function tell(difference: Difference): void {
    for (const listener of [...listeners]) {
      try {
        if (listeners.has(listener)) {
          listener.hear(difference);
        }
      } catch (error) {
        report(new Error("a listener of the canvas failed", { cause: error }));
      }
    }
  }

  const onChange = (difference: Difference) => {
    if (opened !== null) {
      const { client, edits } = opened;

      follow(client, [...difference.changed, ...difference.appeared, ...difference.went]);
      shows = client.confirmed().position;
      edits.look();
    }

    tell(difference);
  };

  const opening: Promise<Shown> =
    closedTabs === undefined
      ? openClient(tab, onChange).then(withoutClosedTabs)
      : openPage({ ...tab, closedTabs }, onChange);

  const client = await opening.catch((error: unknown) => {
    tab.passes?.close();
    throw error;
  });

  const edits = newEdits({
    ...{ canvas, client, report },
    find: (nodeId) => {
      follow(client, [nodeId]);

      return nodes.find(nodeId);
    },
    announce: () => {
      queueMicrotask(() => {
        tell({ changed: new Set(), appeared: new Set(), went: new Set() });
      });
    },
  });

  opened = { client, edits };
  follow(client, client.picture().objects.keys());
  shows = client.confirmed().position;
  edits.look();

  let state = readSaveState(client, edits.isFull());

  let you: Sender | null = null;

  const live: LiveCanvas<C> = {
    ...{ canvas, id, loaded: loaded.promise },
    initialize: edits.initialize,
    ...{ get: nodes.get, list: nodes.list, leftOut: nodes.leftOut },
    ...{ edit: edits.edit, unsaved: edits.unsaved, drop: edits.drop, sendAgain: edits.sendAgain },
    get stop() {
      const { historyId } = client.confirmed();

      return (run: number) => edits.stop(run, historyId);
    },
    get undo() {
      const { historyId } = client.confirmed();

      return (run: number) => edits.undo(run, historyId);
    },
    hold: client.hold,
    runs: () => readRuns(client.picture()),
    you: () => {
      const now = client.picture().you ?? null;

      if (!isSameSender(now, you)) {
        you = now;
      }

      return you;
    },
    subscribe: (hear) => {
      const listener = { hear };

      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    saveState: () => {
      const now = readSaveState(client, edits.isFull());

      if (!isSame(now, state)) {
        state = now;
      }

      return state;
    },
    [Symbol.asyncDispose]: async () => {
      listeners.clear();
      edits.close();
      loaded.reject(new Error("the canvas was closed before it had loaded"));
      tab.passes?.close();
      await client.close();
    },
  };

  insides.set(live, {
    target: seat?.target,
    ...{ edits, history: client.announced, shows: () => shows },
    shownHistory: () => client.confirmed().historyId,
    isReadOnly: () => client.picture().unreadUpTo > 0,
    objects: () => client.picture().objects,
  });

  return live;
}
