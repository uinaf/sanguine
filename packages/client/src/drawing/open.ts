import type { WrittenObject } from "@sanguine.build/core";
import { type NodeOf, readNode } from "@sanguine.build/core/define";

import { unsaved } from "../budget.ts";
import type { Difference, Tab } from "../client.ts";
import { newEdits, type Unsaved } from "../edits.ts";
import type { Point } from "../editor/ink.ts";
import type { Mark, Presence } from "../editor/surface.ts";
import { type ClosedTabs, openPage } from "../page.ts";
import { newDrags } from "./drags.ts";
import { Drawing, Stroke } from "./model.ts";
import { compareIds, compareKeys } from "./order.ts";
import { type Allowed, openPresence, type Peer, strokeOf } from "./presence.ts";
import { type DrawingState, isSameState, readState } from "./state.ts";

export type OpenDrawing = {
  /** Resolves once everything that was saved is there. Closing before that rejects it. */
  readonly loaded: Promise<void>;
  /** Saved and own unsaved marks, in the same order for everybody. An erased one has no ink. */
  readonly marks: () => ReadonlyArray<Mark>;
  /**
   * Shows the ink at once: a new mark without an id, and an erased one with empty ink. Resolves when
   * the server has saved it, which can take hours without a network. Rejects when it was not saved. A
   * mark can change before the device has it. That change waits, and rejects when the mark is not kept.
   */
  readonly save: (id: string | null, ink: string) => Promise<void>;
  /**
   * Changes several marks in one edit: the server saves all of it or nothing. The changes wait
   * together while one of the marks is not on the device yet, and each mark then counts as one waiting
   * change. Rejects as `save` does, and also when a mark is there twice. Then nothing changes.
   */
  readonly saveAll: (changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) => Promise<void>;
  /**
   * Adds several marks in one edit: the server saves all of them or none. `ids` are theirs, in the same
   * order, and `marks` has them at once. `ids` is empty when nothing was added. `saved` ends as `save`
   * does, and also rejects the whole group for empty ink, which is only for erasing.
   */
  readonly addAll: (inks: ReadonlyArray<string>) => {
    readonly ids: ReadonlyArray<string>;
    readonly saved: Promise<void>;
  };
  readonly state: () => DrawingState;
  /**
   * What was not saved and needs a person, also from a page that was closed. Nothing of it goes out by
   * itself.
   */
  readonly unsaved: () => ReadonlyArray<Unsaved>;
  readonly drop: (id: string) => Promise<void>;
  /**
   * Rejects while `canSendAgain` is false or the person may not edit, and then the work stays on the
   * list. After the code `unknown`, it can save a stroke twice.
   */
  readonly sendAgain: (id: string) => Promise<void>;
  /** Others whose pointer is on the drawing. Always empty without `presence`. */
  readonly peers: () => ReadonlyArray<Peer>;
  /**
   * The writers with an open page, each once and this one too, also when they don't move. Empty until the
   * relay of `presence` tells it.
   */
  readonly here: () => ReadonlyArray<string>;
  /**
   * Shows this person to others. Give it to `surface` as `presence`, and call `save` inside its `save`.
   * Without `presence` it does nothing, and also while the server does not let this person edit.
   */
  readonly showPresence: (now: Presence | null) => void;
  /** Temporary displacements of marks in other people's hands, for `surface.drags`. */
  readonly drags: () => ReadonlyMap<string, Point>;
  /** Give this to `surface` as `drag`. Let go after calling `save` or `saveAll` on a drop. */
  readonly showDrag: (ids: ReadonlyArray<string>, by: Point | null) => void;
  readonly close: () => void;
};

export type On = {
  /** `marks`, `state`, `unsaved`, `drags`, `peers` and `here` keep their value until it changes. */
  readonly onChange: () => void;
  readonly presence?: URL | undefined;
};

type Read = {
  readonly object: WrittenObject;
  readonly node: NodeOf<typeof Stroke>;
  readonly mark: Mark;
  readonly order: Uint8Array;
  readonly stroke: string | undefined;
};

type Answer = { readonly status: string; readonly message?: string; readonly next?: string };

type InkChange = Pick<Mark, "id" | "ink">;

type Later = {
  readonly ids: ReadonlySet<string>;
  readonly start: () => void;
  readonly stop: () => void;
};

const byPlace = (one: Read, other: Read): number =>
  compareKeys(one.order, other.order) || compareIds(one.mark.id, other.mark.id);

const isSameMark = (one: Mark, other: Mark | undefined): boolean =>
  one === other || (one.id === other?.id && one.ink === other.ink && one.writer === other.writer);

function requireSaved({ status, message, next }: Answer): void {
  if (status !== "saved") {
    throw new Error(`${message ?? "The stroke was not saved."} ${next ?? ""}`.trim());
  }
}

/** The drawing on a tab that somebody else has made. */
export async function drawingOn(
  tab: Tab & { readonly closedTabs: ClosedTabs },
  { onChange, presence }: On,
): Promise<OpenDrawing> {
  const known = new Map<string, Read>();
  const loaded = Promise.withResolvers<void>();
  const creates = new Map<string, Mark>();
  let queue: ReadonlyArray<Later> = [];
  const justQueued = new Set<Later>();
  let queuedChanges = 0;
  let queuedMarks = 0;
  let queuedBytes = 0;
  const nobody: ReadonlyArray<never> = [];
  const updates = new Map<string, Mark>();
  let isOpen = false;
  let mayOnlyLook = false;
  let live: ReturnType<typeof openPresence> | undefined;
  let isClosed = false;
  let marks: ReadonlyArray<Mark> = [];
  let placed: Array<Read> = [];
  let ordered: ReadonlyArray<Mark> = [];
  const drawn = new Map<string, number>();

  loaded.promise.catch(() => {});

  function read(object: WrittenObject): Read | undefined {
    const before = known.get(object.id);

    if (before?.object === object) {
      return before;
    }

    const node = readNode(Drawing, object);
    const writer = object.fields.find(({ name }) => name === "ink")?.writer.id;

    if (node === undefined || writer === undefined) {
      return undefined;
    }

    const { id, ink } = node;

    const now = {
      object,
      node,
      mark: { id, ink, writer },
      order: object.place.order,
      stroke: strokeOf(ink),
    };

    return now;
  }

  const drags = newDrags(
    tab.clock,
    (id): boolean => {
      const object = isOpen && objects.get(id);

      return Boolean(object && read(object)?.mark.ink);
    },
    (ids, fields, until, waiting): Promise<boolean> => page.drag(ids, fields, until, waiting),
  );

  const page = await openPage(tab, hear, drags);
  const objects = page.picture().objects;

  function nextReady(): Later | undefined {
    const blocked = new Set(creates.keys());

    return queue.find(({ ids }) => {
      if (blocked.isDisjointFrom(ids)) {
        return true;
      }

      for (const id of ids) {
        blocked.add(id);
      }

      return false;
    });
  }

  function startReady(): void {
    for (let next = nextReady(); next !== undefined; next = nextReady()) {
      const started = next;

      queue = queue.filter((each) => each !== started);
      started.start();
    }
  }

  function giveUp(id: string): void {
    const stopped = queue.filter(({ ids }) => ids.has(id));

    creates.delete(id);
    queue = queue.filter((each) => !stopped.includes(each));

    for (const { stop } of stopped) {
      stop();
    }
  }

  function idsOfNew(known: ReadonlySet<string>): ReadonlyArray<string> {
    return page
      .picture()
      .list.flatMap(({ key, work }) =>
        known.has(key) || work.kind !== "changes" ? [] : work.changes,
      )
      .flatMap(({ kind }) => (kind.case === "create" ? [kind.value.objectId] : []));
  }

  function count({ mark, stroke }: Read, by: number): void {
    if (stroke === undefined) {
      return;
    }

    const key = `${mark.writer}:${stroke}`;
    const next = (drawn.get(key) ?? 0) + by;

    if (next === 0) {
      drawn.delete(key);
    } else {
      drawn.set(key, next);
    }
  }

  function position(item: Read): number {
    let start = 0;
    let end = placed.length;

    while (start < end) {
      const middle = Math.floor((start + end) / 2);
      const before = placed[middle];

      if (before && byPlace(before, item) < 0) {
        start = middle + 1;
      } else {
        end = middle;
      }
    }

    return start;
  }

  function take(ids: ReadonlySet<string>): void {
    const { objects } = page.picture();
    const batch = ids.size > 1 ? placed.filter(({ mark }) => !ids.has(mark.id)) : undefined;

    for (const id of ids) {
      const old = known.get(id);
      const object = objects.get(id);
      const item = object && read(object);

      if (old) {
        count(old, -1);
        known.delete(id);

        if (!batch) {
          const at = position(old);
          placed.splice(at, 1);
          ordered = ordered.toSpliced(at, 1);
        }
      }

      if (item) {
        known.set(id, item);
        count(item, 1);

        if (batch) {
          batch.push(item);
        } else {
          const at = position(item);
          placed.splice(at, 0, item);
          ordered = ordered.toSpliced(at, 0, item.mark);
        }
      }
    }

    if (batch) {
      placed = batch.sort(byPlace);
      ordered = placed.map(({ mark }) => mark);
    }

    for (const id of ids) {
      if (known.has(id)) {
        creates.delete(id);
      }
    }
  }

  function look(): void {
    if (queue.length) {
      startReady();
    }

    const all = creates.size ? [...ordered, ...creates.values()] : ordered;
    const next = updates.size ? all.map((mark) => updates.get(mark.id) ?? mark) : all;

    if (
      next !== marks &&
      (next.length !== marks.length || next.some((mark, i) => !isSameMark(mark, marks[i])))
    ) {
      marks = next;
    }
  }

  function readNow(): DrawingState {
    const now = readState(page.picture(), isBehind(), mayOnlyLook);

    return { ...now, waiting: now.waiting + queuedChanges, keeping: now.keeping + queuedChanges };
  }

  function noteRights(): void {
    const { access, connection } = page.picture();

    if (access === "view_only" || access === "no_access") {
      mayOnlyLook = true;
    } else if (connection === "live") {
      mayOnlyLook = false;
    }
  }

  function presenceNow(): Allowed {
    const { access, isWelcome, you } = page.picture();

    if (you === undefined || !isWelcome || access === "no_access" || access === "no_pass") {
      return "none";
    }

    return mayOnlyLook ? "look" : "draw";
  }

  function requireRight(): void {
    const { you, access } = page.picture();

    if (you !== undefined && mayOnlyLook) {
      throw new Error(
        access === "no_access"
          ? "You have no access to this drawing any more."
          : "You can only look at this drawing.",
      );
    }
  }

  const isBehind = (): boolean =>
    creates.size + updates.size > 0 ||
    edits.unsaved().length > 0 ||
    page.confirmed().historyId !== page.announced().id ||
    page.picture().list.some((item) => item.state === "saved" && item.position === undefined);

  function tell(): void {
    if (isClosed) {
      return;
    }

    try {
      onChange();
    } catch (cause) {
      tab.report(new Error("a listener of the drawing failed", { cause }));
    }
  }

  function hear({ changed, appeared, went }: Difference): void {
    if (!isOpen) {
      return;
    }

    const different = changed.size + appeared.size + went.size > 0;

    if (different) {
      take(new Set([...changed, ...appeared, ...went]));
      look();
    }

    if (isClosed) {
      return;
    }

    if (different) {
      live?.reconcile();
    }

    noteRights();
    drags.reconcile(page.confirmed().position, different);
    live?.allow(presenceNow());

    if (page.picture().connection === "live") {
      loaded.resolve();
    }

    edits.look();
    tell();
  }

  const edits = newEdits({
    ...{ canvas: Drawing, client: page, report: tab.report },
    lastOrder: () => placed.at(-1)?.order,
    idsInOrder: true,
    find: (id) => page.picture().objects.get(id),
    announce: () => {
      queueMicrotask(tell);
    },
  });

  isOpen = true;
  take(new Set(page.picture().objects.keys()));
  look();
  edits.look();
  noteRights();

  let state = readNow();

  function close(): void {
    if (isClosed) {
      return;
    }

    isClosed = true;
    drags.stop();
    live?.close();
    edits.close();

    for (const { stop } of queue) {
      stop();
    }

    queue = [];
    loaded.reject(new Error("the drawing was closed before it had loaded"));
    page.close().catch((cause: unknown) => {
      tab.report(new Error("the drawing did not close", { cause }));
    });
  }

  function create(inks: ReadonlyArray<string>) {
    const writer = readNow().you ?? "";
    const known = new Set(page.picture().list.map(({ key }) => key));
    const saving = edits.edit(inks.map((ink) => Stroke.create({ ink })));
    const ids = idsOfNew(known);

    for (const [at, ink] of inks.entries()) {
      const id = ids[at];

      if (id !== undefined) {
        creates.set(id, { id, ink, writer });
      }
    }

    const saved = finish(saving, inks, () => {
      const missing = ids.filter((id) => creates.has(id));

      if (missing.length) {
        for (const id of missing) {
          giveUp(id);
        }

        look();
      }
    });

    return { ids, saved };
  }

  function nodeOf(id: string): Read["node"] {
    const object = page.picture().objects.get(id);
    const node = object && read(object)?.node;

    if (node === undefined) {
      throw new Error("This stroke is no longer on the drawing.");
    }

    return node;
  }

  function change(changes: ReadonlyArray<InkChange>): Promise<Answer> {
    return edits.edit(changes.map(({ id, ink }) => Stroke.update(nodeOf(id), { ink })));
  }

  function requireEachOnce(changes: ReadonlyArray<InkChange>): void {
    const ids = new Set<string>();

    for (const { id } of changes) {
      if (ids.has(id)) {
        throw new Error("A stroke is in this change twice.");
      }

      if (!creates.has(id)) {
        nodeOf(id);
      }

      ids.add(id);
    }
  }

  function changeLater(changes: ReadonlyArray<InkChange>): Promise<Answer> {
    const full = "Too many changes are waiting for the device. Try again after it catches up.";
    const count = changes.length;

    if (queuedMarks + count > unsaved.edits) {
      throw new Error(full);
    }

    const kept = changes.map(({ id, ink }) => (count === 1 ? ink : id + ink));
    const bytes = kept.reduce((sum, text) => sum + new TextEncoder().encode(text).byteLength, 0);

    if (queuedBytes + bytes > unsaved.bytes) {
      throw new Error(full);
    }

    queuedChanges += 1;
    queuedMarks += count;
    queuedBytes += bytes;

    const release = () => {
      queuedChanges -= 1;
      queuedMarks -= count;
      queuedBytes -= bytes;
    };

    return new Promise((resolve, reject) => {
      const later: Later = {
        ids: new Set(changes.map(({ id }) => id)),
        start: () => {
          release();

          try {
            resolve(change(changes));
          } catch (error) {
            reject(error);
          }

          drags.goOn(later, true);
        },
        stop: () => {
          release();

          if (isClosed) {
            reject(new Error("The drawing is closed."));

            return;
          }

          reject(
            new Error(
              changes.length === 1
                ? "The stroke was not saved, so this change of it was not saved either."
                : "One of these strokes was not saved, so none of these changes was saved.",
            ),
          );

          drags.goOn(later, false);
        },
      };

      queue = [...queue, later];
      justQueued.add(later);
      queueMicrotask(() => {
        justQueued.delete(later);
      });
    });
  }

  function requireOpen(): void {
    if (isClosed) {
      throw new Error("The drawing is closed.");
    }

    requireRight();
  }

  async function finish(saving: Promise<Answer>, inks: ReadonlyArray<string>, end: () => void) {
    look();
    tell();

    let isSaved = false;

    try {
      requireSaved(await saving);
      isSaved = true;
    } finally {
      for (const ink of inks) {
        live?.answered(ink, isSaved);
      }

      end();
      tell();
    }
  }

  async function add(value: string): Promise<void> {
    requireOpen();

    await create([live?.tag(value) ?? value]).saved;
  }

  function addAll(inks: ReadonlyArray<string>): ReturnType<OpenDrawing["addAll"]> {
    try {
      requireOpen();

      if (inks.includes("")) {
        throw new Error("A new stroke cannot have empty ink.");
      }
    } catch (error) {
      return { ids: [], saved: Promise.reject(error) };
    }

    return inks.length === 0 ? { ids: [], saved: Promise.resolve() } : create([...inks]);
  }

  async function saveAll(changes: ReadonlyArray<InkChange>): Promise<void> {
    requireOpen();

    if (changes.length === 0) {
      return;
    }

    requireEachOnce(changes);

    const writer = readNow().you ?? "";
    const shown = changes.map(({ id, ink }): Mark => ({ id, ink, writer }));

    const mustWait = shown.some(
      ({ id }) => creates.has(id) || queue.some(({ ids }) => ids.has(id)),
    );

    const saving = mustWait ? changeLater(shown) : change(shown);

    for (const mark of shown) {
      updates.set(mark.id, mark);
    }

    await finish(
      saving,
      shown.map(({ ink }) => ink),
      () => {
        for (const mark of shown) {
          if (updates.get(mark.id) === mark) {
            updates.delete(mark.id);
          }
        }

        look();
      },
    );
  }

  if (presence !== undefined) {
    try {
      live = openPresence({
        url: presence,
        onChange: tell,
        isDrawn: (writer, stroke) => drawn.has(`${writer}:${stroke}`),
      });
      live.allow(presenceNow());
    } catch (error) {
      close();
      throw error;
    }
  }

  if (page.picture().connection === "live") {
    loaded.resolve();
  }

  return {
    loaded: loaded.promise,
    marks: () => marks,
    save: (id, ink) => (id === null ? add(ink) : saveAll([{ id, ink }])),
    ...{ saveAll, addAll },
    state: () => {
      const now = readNow();

      state = isSameState(now, state) ? state : now;

      return state;
    },
    ...{ unsaved: edits.unsaved, drop: edits.drop },
    sendAgain: async (id) => {
      requireRight();
      requireSaved(await edits.sendAgain(id));
    },
    peers: () => live?.peers() ?? nobody,
    here: () => live?.here() ?? nobody,
    showPresence: (now) => {
      live?.show(now);
    },
    drags: drags.shown,
    showDrag: (ids, by) => {
      if (!isClosed && isOpen && !mayOnlyLook && page.picture().connection === "live") {
        for (const change of by ? [] : queue.filter((each) => justQueued.has(each))) {
          drags.dropLater(change);
        }

        drags.move(ids, by);
      }
    },
    close,
  };
}
