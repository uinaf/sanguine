import type { WrittenObject } from "@sanguine.build/core";
import { type NodeOf, readNode } from "@sanguine.build/core/define";

import { unsaved } from "../budget.ts";
import type { Difference, Tab } from "../client.ts";
import { newEdits, type Unsaved } from "../edits.ts";
import type { Mark, Presence } from "../editor/surface.ts";
import { type ClosedTabs, openPage } from "../page.ts";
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
  /** Others with an open page. Always empty without `presence`. */
  readonly peers: () => ReadonlyArray<Peer>;
  /**
   * Shows this person to others. Give it to `surface` as `presence`, and call `save` inside its `save`.
   * Without `presence` it does nothing, and also while the server does not let this person edit.
   */
  readonly showPresence: (now: Presence | null) => void;
  readonly close: () => void;
};

export type On = {
  /** `marks`, `state`, `unsaved` and `peers` keep their value until it changes. */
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

type Create = {
  readonly mark: Mark;
  readonly next: Array<{ readonly start: () => void; readonly stop: () => void }>;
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
  const creates = new Map<string, Create>();
  let queuedChanges = 0;
  let queuedBytes = 0;
  const nobody: ReadonlyArray<Peer> = [];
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

  const page = await openPage(tab, hear);

  function startNext(id: string): void {
    const next = creates.get(id)?.next ?? [];

    creates.delete(id);

    for (const { start } of next) {
      start();
    }
  }

  function giveUp(id: string): void {
    const next = creates.get(id)?.next ?? [];

    creates.delete(id);

    for (const { stop } of next) {
      stop();
    }
  }

  function idOfNew(known: ReadonlySet<string>): string | undefined {
    for (const { key, work } of page.picture().list) {
      const kind = work.kind === "changes" ? work.changes[0]?.kind : undefined;

      if (!known.has(key) && kind?.case === "create") {
        return kind.value.objectId;
      }
    }

    return undefined;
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
      if (creates.has(id) && objects.has(id)) {
        startNext(id);
      }
    }
  }

  function look(): void {
    const all = creates.size
      ? [...ordered, ...[...creates.values()].map(({ mark }) => mark)]
      : ordered;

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

    if (you === undefined || access === "no_access" || access === "no_pass") {
      return "none";
    }

    return isWelcome && !mayOnlyLook ? "draw" : "look";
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
    page.confirmed().historyId !== page.history() ||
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
    find: (id) => page.picture().objects.get(id),
    announce: () => {
      queueMicrotask(tell);
    },
  });

  isOpen = true;
  take(new Set(page.picture().objects.keys()));
  look();
  noteRights();

  let state = readNow();

  function close(): void {
    if (isClosed) {
      return;
    }

    isClosed = true;
    live?.close();
    edits.close();

    for (const { next } of creates.values()) {
      for (const { stop } of next.splice(0)) {
        stop();
      }
    }

    loaded.reject(new Error("the drawing was closed before it had loaded"));
    page.close().catch((cause: unknown) => {
      tab.report(new Error("the drawing did not close", { cause }));
    });
  }

  function create(ink: string, writer: string) {
    const known = new Set(page.picture().list.map(({ key }) => key));
    const saving = edits.edit(Stroke.create({ ink }));
    const id = idOfNew(known);

    if (id !== undefined) {
      creates.set(id, { mark: { id, ink, writer }, next: [] });
    }

    return { id, saving };
  }

  function change(id: string, ink: string): Promise<Answer> {
    const object = page.picture().objects.get(id);
    const before = object && read(object)?.node;

    if (before === undefined) {
      throw new Error("This stroke is no longer on the drawing.");
    }

    return edits.edit(Stroke.update(before, { ink }));
  }

  function changeLater(id: string, ink: string, { next }: Create): Promise<Answer> {
    const bytes = new TextEncoder().encode(ink).byteLength;

    if (queuedChanges >= unsaved.edits || queuedBytes + bytes > unsaved.bytes) {
      throw new Error(
        "Too many changes are waiting for the device. Try again after it catches up.",
      );
    }

    queuedChanges += 1;
    queuedBytes += bytes;

    const release = () => {
      queuedChanges -= 1;
      queuedBytes -= bytes;
    };

    return new Promise((resolve, reject) => {
      next.push({
        start: () => {
          release();

          try {
            resolve(change(id, ink));
          } catch (error) {
            reject(error);
          }
        },
        stop: () => {
          release();
          reject(
            new Error(
              isClosed
                ? "The drawing is closed."
                : "The stroke was not saved, so this change of it was not saved either.",
            ),
          );
        },
      });
    });
  }

  function update(id: string, ink: string, writer: string) {
    const created = creates.get(id);
    const saving = created === undefined ? change(id, ink) : changeLater(id, ink, created);
    const mark = { id, ink, writer };

    updates.set(id, mark);

    return { id, mark, saving };
  }

  async function save(given: string | null, value: string): Promise<void> {
    if (isClosed) {
      throw new Error("The drawing is closed.");
    }

    requireRight();

    const writer = readNow().you ?? "";
    const ink = given === null ? (live?.tag(value) ?? value) : value;

    const { id, mark, saving } =
      given === null ? { ...create(ink, writer), mark: undefined } : update(given, ink, writer);

    look();
    tell();

    try {
      requireSaved(await saving);
      live?.answered(ink, true);
    } catch (error) {
      live?.answered(ink, false);
      throw error;
    } finally {
      if (mark !== undefined && updates.get(mark.id) === mark) {
        updates.delete(mark.id);
      }

      look();

      if (mark === undefined && id !== undefined && creates.has(id)) {
        giveUp(id);
        look();
      }

      tell();
    }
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
    save,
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
    showPresence: (now) => {
      live?.show(now);
    },
    close,
  };
}
