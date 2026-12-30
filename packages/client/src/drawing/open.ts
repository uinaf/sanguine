import type { WrittenObject } from "@sanguine.build/core";
import { type NodeOf, readNode } from "@sanguine.build/core/define";

import { unsaved } from "../budget.ts";
import type { Difference, Tab } from "../client.ts";
import { newEdits, type Unsaved } from "../edits.ts";
import type { Mark, Presence } from "../editor/surface.ts";
import { type ClosedTabs, openPage } from "../page.ts";
import { Drawing, Stroke } from "./model.ts";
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
  readonly node: NodeOf<typeof Stroke>;
  readonly mark: Mark;
  readonly stroke: string | undefined;
};

type Answer = { readonly status: string; readonly message?: string; readonly next?: string };

type InkChange = Pick<Mark, "id" | "ink">;

type Later = {
  readonly ids: ReadonlySet<string>;
  readonly start: () => void;
  readonly stop: () => void;
};

const byId = ({ id: one }: Mark, { id: other }: Mark): number =>
  one === other ? 0 : one < other ? -1 : 1;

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
  const known = new WeakMap<WrittenObject, Read>();
  const loaded = Promise.withResolvers<void>();
  const creates = new Map<string, Mark>();
  let queue: ReadonlyArray<Later> = [];
  let queuedChanges = 0;
  let queuedMarks = 0;
  let queuedBytes = 0;
  const nobody: ReadonlyArray<Peer> = [];
  const updates = new Map<string, Mark>();
  let isOpen = false;
  let mayOnlyLook = false;
  let live: ReturnType<typeof openPresence> | undefined;
  let isClosed = false;
  let marks: ReadonlyArray<Mark> = [];
  let drawn: ReadonlySet<string> = new Set();

  loaded.promise.catch(() => {});

  function read(object: WrittenObject): Read | undefined {
    const before = known.get(object);

    if (before !== undefined) {
      return before;
    }

    const node = readNode(Drawing, object);
    const writer = object.fields.find(({ name }) => name === "ink")?.writer.id;

    if (node === undefined || writer === undefined) {
      return undefined;
    }

    const { id, ink } = node;
    const now = { node, mark: { id, ink, writer }, stroke: strokeOf(ink) };

    known.set(object, now);

    return now;
  }

  const page = await openPage(tab, hear);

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

  function idOfNew(known: ReadonlySet<string>): string | undefined {
    for (const { key, work } of page.picture().list) {
      const kind = work.kind === "changes" ? work.changes[0]?.kind : undefined;

      if (!known.has(key) && kind?.case === "create") {
        return kind.value.objectId;
      }
    }

    return undefined;
  }

  function look(): void {
    const all = [...page.picture().objects.values()].flatMap((object) => read(object) ?? []);
    const saved = all.map(({ mark }) => mark).toSorted(byId);

    for (const { id } of saved) {
      creates.delete(id);
    }

    startReady();

    drawn = new Set(
      all.flatMap(({ mark, stroke }) => (stroke === undefined ? [] : `${mark.writer}:${stroke}`)),
    );
    marks = [...saved, ...creates.values()].map((mark) => updates.get(mark.id) ?? mark);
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
    if (!isOpen || isClosed) {
      return;
    }

    if (changed.size + appeared.size + went.size > 0) {
      look();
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
    find: (id) => page.picture().objects.get(id),
    announce: () => {
      queueMicrotask(tell);
    },
  });

  isOpen = true;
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
      creates.set(id, { id, ink, writer });
    }

    return { id, saving };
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
        },
        stop: () => {
          release();
          reject(
            new Error(
              changes.length === 1
                ? "The stroke was not saved, so this change of it was not saved either."
                : "One of these strokes was not saved, so none of these changes was saved.",
            ),
          );
        },
      };

      queue = [...queue, later];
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

    const ink = live?.tag(value) ?? value;
    const { id, saving } = create(ink, readNow().you ?? "");

    await finish(saving, [ink], () => {
      look();

      if (id !== undefined && creates.has(id)) {
        giveUp(id);
        look();
      }
    });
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
    saveAll,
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
