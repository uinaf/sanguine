import { ask, type Core } from "@sanguine.build/core";
import {
  type Answer,
  type CanvasObject,
  type Change,
  type ClientMessageKind,
  decodeEntry,
  type Edit,
  encodeClientMessage,
  encodeEditContent,
  type Entries,
  RefusalReason,
  StateCopy,
  type Welcome,
} from "@sanguine.build/proto/v1";
import { type OpenServerMessage, openServerMessage } from "@sanguine.build/proto/v1/open";

const protocol = 1;

export const patience = { answerMs: 10_000, longestPauseMs: 2000 };

/**
 * `open` was never sent. `sent` waits for its answer. `saved` waits for its entry. An edit leaves
 * the list when its entry loads or when it is refused.
 */
export type OpenEdit = { edit: Edit; state: "open" | "sent" | "saved" };

/** An edit that ended, and that the canvas may not have. */
export type UnresolvedEdit = { edit: Edit; state: "unknown" | "not sent" };

/** What the device keeps, so that no edit is lost when the page closes. */
export type Kept = {
  clientId: string;
  historyId: string;
  nextNumber: number;
  edits: ReadonlyArray<OpenEdit>;
  /** They stay until the person decides. */
  unresolved: ReadonlyArray<UnresolvedEdit>;
};

export interface Device {
  readonly load: () => Promise<Kept | undefined>;
  /** Resolves when the device has it. No edit is sent before that. */
  readonly keep: (kept: Kept) => Promise<void>;
}

export type Clock = {
  /** Ends early when `stopped` does. */
  readonly sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
};

export type Socket = {
  readonly send: (message: Uint8Array) => void;
  readonly close: () => void;
};

export type Listener = {
  readonly opened: () => void;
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
  readonly report: (problem: Error) => void;
};

/** `unknown`: it may already be saved. `not sent`: it was never sent, so it is not saved. */
export type EditEnd =
  | { state: "saved"; position: number }
  | { state: "refused"; reason: RefusalReason }
  | { state: "unknown" }
  | { state: "not sent" };

export type EditState = OpenEdit["state"] | EditEnd["state"];

export type Picture = {
  /** `live` once the tab has every entry that the server had when it said welcome. */
  connection: "offline" | "hello" | "live";
  objects: ReadonlyArray<CanvasObject>;
  /** Numbers without an end, in order. */
  open: ReadonlyArray<{ number: number; state: OpenEdit["state"] }>;
  /** What the device keeps of the edits that ended as `unknown` or `not sent`. */
  unresolved: ReadonlyArray<UnresolvedEdit>;
};

export interface Client {
  readonly picture: () => Picture;
  /** Gives the number of the edit once it shows and the device has it. */
  readonly change: (changes: ReadonlyArray<Change>) => Promise<number>;
  /** How one edit of this session ended, or how far it is. */
  readonly edit: (number: number) => EditEnd | { state: OpenEdit["state"] } | undefined;
  /** Takes an unresolved edit off the device, because the person said so. */
  readonly forget: (number: number) => Promise<void>;
  readonly close: () => void;
}

class Broken extends Error {
  override readonly name = "Broken";
}

type Connection = {
  socket: Socket | undefined;
  state: "hello" | "live";
  newest: number;
  over: AbortController;
};

type Copy = { core: Core; position: number };

type NextCopy = { core: Core | undefined; position: number; goal: number };

const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

function readShown(core: Core): Array<CanvasObject> {
  const found: Array<CanvasObject> = [];

  for (let page = 0; ; page += 1) {
    const output = ask(core, { case: "read", value: { copy: StateCopy.shown, page } });

    if (output.case !== "shown") {
      throw new Broken(`the core does not show its objects: ${output.case}`);
    }

    found.push(...output.value.objects);

    if (!output.value.more) {
      return found;
    }
  }
}

/** A mistake in `onChange` stays outside: it never ends the connection. */
export async function openClient(tab: Tab, onChange: () => void): Promise<Client> {
  const { openCore, device, clock, connect, digest, random, report } = tab;
  const kept = await device.load();
  const ends = new Map<number, EditEnd>();
  const newEnds = new Map<number, EditEnd>();
  const keptEnds = new Map<number, EditEnd>();
  const stopped = new AbortController();

  let shown: Copy = { core: await openCore(), position: 0 };
  let next: NextCopy | undefined;
  let author = "";
  let clientId = kept?.clientId ?? "";
  let historyId = kept?.historyId ?? "";
  let nextNumber = kept?.nextNumber ?? 1;
  let edits: ReadonlyArray<OpenEdit> = kept?.edits ?? [];
  let unresolved: ReadonlyArray<UnresolvedEdit> = kept?.unresolved ?? [];
  let recorded = { edits, unresolved };
  let visible = { ...recorded, position: 0 };
  let isOldHistory = false;
  let landed: ReadonlyArray<{ edit: Edit; position: number }> = [];
  let objects: ReadonlyArray<CanvasObject> = [];
  let connection: Connection | undefined;
  let turns: Promise<void> = Promise.resolve();

  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = turns.then(work);

    turns = turn.then(
      () => {},
      () => {},
    );

    return turn;
  }

  const announce = () => {
    queueMicrotask(onChange);
  };

  async function keep(): Promise<void> {
    await device.keep({ clientId, historyId, nextNumber, edits, unresolved });
    recorded = { edits, unresolved };

    for (const [number, how] of newEnds) {
      keptEnds.set(number, how);
    }

    newEnds.clear();
  }

  function showStates(): void {
    const waiting = visible.edits.filter(({ edit }) => keptEnds.has(edit.number));

    visible = {
      ...visible,
      edits: [...waiting, ...recorded.edits].toSorted(
        (one, other) => one.edit.number - other.edit.number,
      ),
      unresolved: recorded.unresolved.filter(({ edit }) => !keptEnds.has(edit.number)),
    };
    announce();
  }

  const oldestOpenEdit = (): number =>
    edits.find(({ state }) => state !== "saved")?.edit.number ?? nextNumber;

  function preview(core: Core, list: ReadonlyArray<OpenEdit>): void {
    const onTop = new Map(
      [...landed.filter(({ position }) => position > shown.position), ...list].map(({ edit }) => [
        edit.number,
        edit,
      ]),
    );

    const inOrder = [...onTop.values()].toSorted((one, other) => one.number - other.number);

    const proposals = inOrder.map((edit) => ({
      author: { id: author },
      oldestOpenEdit: 1,
      edit,
    }));

    const output = ask(core, { case: "preview", value: { proposals } });

    if (output.case !== "done") {
      throw new Broken(`the core does not show the open edits: ${output.case}`);
    }
  }

  function show(): void {
    if (next?.core !== undefined && next.position >= next.goal) {
      shown = { core: next.core, position: next.position };
      next = undefined;
    }

    landed = landed.filter(({ position }) => position > shown.position);

    try {
      if (author !== "") {
        preview(shown.core, recorded.edits);
      }

      objects = readShown(shown.core);
    } catch (error) {
      showStates();

      if (next === undefined) {
        throw error;
      }

      return;
    }

    if (isOldHistory) {
      ends.clear();
      isOldHistory = false;
    }

    for (const [number, how] of keptEnds) {
      ends.set(number, how);
    }

    keptEnds.clear();
    visible = { ...recorded, position: shown.position };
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

  async function sendEdits(now: Connection, toSend: ReadonlyArray<OpenEdit>): Promise<void> {
    if (connection !== now || toSend.length === 0) {
      return;
    }

    edits = edits.map(({ edit, state }) => ({ edit, state: state === "open" ? "sent" : state }));
    await keep();
    showStates();

    if (connection !== now) {
      return;
    }

    for (const { edit } of toSend) {
      send({ case: "edit", value: edit });
    }

    const last = toSend.at(-1)?.edit.number ?? 0;

    void waitFor(now, () =>
      edits.some(({ edit, state }) => edit.number <= last && state === "sent"),
    );
  }

  async function waitFor(now: Connection, isWaiting: () => boolean): Promise<void> {
    await clock.sleep(patience.answerMs, now.over.signal);

    if (connection === now && isWaiting()) {
      now.socket?.close();
      hangUp(now);
    }
  }

  async function catchUp(now: Connection): Promise<void> {
    const isBehind = () => connection === now && (next ?? shown).position < now.newest;

    while (isBehind()) {
      const { position } = next ?? shown;

      await waitFor(now, () => isBehind() && (next ?? shown).position === position);
    }
  }

  function end(number: number, how: EditEnd): void {
    const { state } = how;

    if (state === "unknown" || state === "not sent") {
      unresolved = [
        ...unresolved,
        ...edits.filter(({ edit }) => edit.number === number).map(({ edit }) => ({ edit, state })),
      ];
    }

    newEnds.set(number, how);
    edits = edits.filter(({ edit }) => edit.number !== number);
  }

  function endAll(): void {
    for (const { edit, state } of edits) {
      end(edit.number, { state: state === "open" ? "not sent" : "unknown" });
    }
  }

  async function welcome(now: Connection, value: Welcome): Promise<void> {
    const isOtherClient = clientId !== "" && clientId !== value.clientId;
    const isOtherHistory = historyId !== "" && historyId !== value.historyId;

    if (isOtherHistory) {
      next = { core: await openCore(), position: 0, goal: value.position };
      isOldHistory = true;
      landed = [];
    }

    if (isOtherClient || isOtherHistory) {
      endAll();
    }

    ({ clientId, historyId } = value);
    author = value.you.id;
    now.state = "live";
    now.newest = value.position;
    void catchUp(now);
    await keep();
    show();
    await sendEdits(
      now,
      edits.filter(({ state }) => state !== "saved"),
    );
  }

  async function loadEntries({ after, entries }: Entries): Promise<void> {
    const copy = next ?? shown;

    if (after !== copy.position) {
      throw new Broken(`the next entries follow ${after}, and this tab has ${copy.position}`);
    }

    if (copy.core === undefined) {
      throw new Broken("there is no core to take the entries");
    }

    const output = ask(copy.core, { case: "load", value: { after, entries } });

    if (output.case !== "done") {
      throw new Broken(`the core does not take the entries after ${after}`);
    }

    for (const [index, bytes] of entries.entries()) {
      const entry = decodeEntry(bytes);

      if (entry.ok && entry.value.clientId === clientId) {
        const { editNumber, digest: saved } = entry.value;
        const mine = edits.find(({ edit }) => edit.number === editNumber);

        if (mine !== undefined && isSame(mine.edit.digest, saved)) {
          const position = after + index + 1;

          end(editNumber, { state: "saved", position });
          landed = [...landed, { edit: mine.edit, position }];
        } else if (mine !== undefined) {
          end(editNumber, { state: "unknown" });
        }
      }
    }

    copy.position += entries.length;
    await keep();
    show();
  }

  async function hear({ clientId: to, editNumber, outcome }: Answer): Promise<void> {
    const mine = edits.find(({ edit }) => edit.number === editNumber);

    if (to !== clientId || mine === undefined) {
      return;
    }

    if (outcome.case === "saved") {
      edits = edits.map((each) => (each === mine ? { edit: each.edit, state: "saved" } : each));
    } else if (outcome.case === "refused" && outcome.value.reason !== RefusalReason.numberReused) {
      end(editNumber, { state: "refused", reason: outcome.value.reason });
    } else {
      end(editNumber, { state: "unknown" });
    }

    await keep();
    show();
  }

  async function add(number: number, more: ReadonlyArray<OpenEdit>): Promise<void> {
    const before = edits;

    try {
      preview(shown.core, more);
    } catch (error) {
      if (next === undefined && Error.isError(error) && error.name === "CoreTrapped") {
        startOver(error);
      }

      throw new Broken("the core does not take the edit", { cause: error });
    }

    edits = more;
    nextNumber = number + 1;

    try {
      await keep();
    } catch (error) {
      edits = before;
      showKept();
      throw new Broken("the device did not keep the edit", { cause: error });
    }

    showKept();
  }

  async function sendNew(number: number): Promise<void> {
    const now = connection;

    if (now?.state !== "live") {
      return;
    }

    try {
      await sendEdits(
        now,
        edits.filter(({ edit }) => edit.number === number),
      );
    } catch (error) {
      report(new Broken("an edit was not sent", { cause: error }));
      now.socket?.close();
      hangUp(now);
    }
  }

  async function take(now: Connection, kind: OpenServerMessage["kind"]): Promise<void> {
    switch (kind.case) {
      case "welcome":
        await welcome(now, kind.value);
        break;
      case "entries":
        await loadEntries(kind.value);
        break;
      case "answer":
        await hear(kind.value);
        break;
      case "reconnect":
        now.socket?.close();
        hangUp(now);
        break;
      case "drag":
      case "unknown":
        break;
    }
  }

  async function receive(now: Connection, bytes: Uint8Array): Promise<void> {
    try {
      const message = await openServerMessage(bytes);

      if (connection !== now) {
        return;
      }

      if (!message.ok) {
        throw new Broken(`a message from the server cannot be read: ${message.refusal.reason}`);
      }

      await take(now, message.value.kind);
    } catch (error) {
      startOver(error);
    }
  }

  function startOver(cause: unknown): void {
    const last = connection;

    report(new Broken("the tab starts again from the first entry", { cause }));
    next = { core: undefined, position: 0, goal: next?.goal ?? shown.position };

    if (last !== undefined) {
      last.socket?.close();
      hangUp(last);
    }
  }

  function hangUp(now: Connection): void {
    if (connection !== now) {
      return;
    }

    connection = undefined;
    now.over.abort();
    announce();
    void dialLater();
  }

  async function dialLater(): Promise<void> {
    await clock.sleep(random() * patience.longestPauseMs, stopped.signal);
    await inTurn(dial);
  }

  function greet(now: Connection): void {
    if (connection !== now) {
      return;
    }

    const { position } = next ?? shown;
    const history = position === 0 ? "" : historyId;

    try {
      send({ case: "hello", value: { protocol, clientId, historyId: history, position } });
    } catch (error) {
      report(new Broken("the tab cannot say hello", { cause: error }));
      now.socket?.close();
      hangUp(now);
    }
  }

  async function dial(): Promise<void> {
    try {
      if (next !== undefined && next.core === undefined) {
        next = { ...next, core: await openCore() };
      }
    } catch (error) {
      report(new Broken("there is no new core", { cause: error }));
      void dialLater();

      return;
    }

    if (stopped.signal.aborted) {
      return;
    }

    const now: Connection = {
      socket: undefined,
      state: "hello",
      newest: 0,
      over: new AbortController(),
    };

    connection = now;

    try {
      now.socket = connect({
        opened: () => {
          void inTurn(async () => {
            greet(now);
          });
        },
        received: (bytes) => {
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

  await inTurn(dial);

  function connectionState(): Picture["connection"] {
    if (connection === undefined) {
      return "offline";
    }

    return connection.state === "live" &&
      next === undefined &&
      visible.position >= connection.newest
      ? "live"
      : "hello";
  }

  return {
    picture: () => ({
      connection: connectionState(),
      objects,
      open: visible.edits.map(({ edit, state }) => ({ number: edit.number, state })),
      unresolved: visible.unresolved,
    }),
    edit: (number) =>
      ends.get(number) ??
      visible.edits.filter(({ edit }) => edit.number === number).map(({ state }) => ({ state }))[0],
    change: (changes) =>
      inTurn(async () => {
        if (author === "") {
          throw new Broken("the canvas has not loaded yet");
        }

        const content = encodeEditContent({ changes });

        if (!content.ok) {
          throw new Broken(`the change is not allowed: ${content.refusal.field}`);
        }

        const number = nextNumber;
        const edit = { clientId, number, digest: await digest(content.bytes), changes };

        await add(number, [...edits, { edit, state: "open" }]);
        await sendNew(number);

        return number;
      }),
    forget: (number) =>
      inTurn(async () => {
        const before = unresolved;

        unresolved = before.filter(({ edit }) => edit.number !== number);

        try {
          await keep();
        } catch (error) {
          unresolved = before;
          throw new Broken("the device did not forget the edit", { cause: error });
        }

        showStates();
      }),
    close: () => {
      stopped.abort();

      const last = connection;

      connection = undefined;
      last?.over.abort();
      last?.socket?.close();
    },
  };
}
