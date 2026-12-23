import { ask, type Core } from "@sanguine.build/core";
import {
  type Answer,
  type CanvasObject,
  type Change,
  type ClientMessageKind,
  decodeEntry,
  decodeServerMessage,
  type Edit,
  encodeClientMessage,
  encodeEditContent,
  type Entries,
  RefusalReason,
  type ServerMessageKind,
  StateCopy,
  type Welcome,
} from "@sanguine.build/proto/v1";

const protocol = 1;

export const patience = { answerMs: 10_000, longestPauseMs: 2000 };

/**
 * `open` was never sent. `sent` waits for its answer. `saved` waits for its entry. An edit leaves
 * the list when its entry loads or when it is refused.
 */
export type OpenEdit = { edit: Edit; state: "open" | "sent" | "saved" };

/** What the device keeps, so that no edit is lost when the page closes. */
export type Kept = {
  clientId: string;
  historyId: string;
  nextNumber: number;
  edits: ReadonlyArray<OpenEdit>;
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
};

export interface Client {
  readonly picture: () => Picture;
  /** Gives the number of the edit once it shows and the device has it. */
  readonly change: (changes: ReadonlyArray<Change>) => Promise<number>;
  /** How one edit of this session ended, or how far it is. */
  readonly edit: (number: number) => EditEnd | { state: OpenEdit["state"] } | undefined;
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

const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

/** A mistake in `onChange` stays outside: it never ends the connection. */
export async function openClient(tab: Tab, onChange: () => void): Promise<Client> {
  const { openCore, device, clock, connect, digest, random, report } = tab;
  const kept = await device.load();
  const ends = new Map<number, EditEnd>();
  const stopped = new AbortController();

  let core = await openCore();
  let position = 0;
  let author = "";
  let clientId = kept?.clientId ?? "";
  let historyId = kept?.historyId ?? "";
  let nextNumber = kept?.nextNumber ?? 1;
  let edits: ReadonlyArray<OpenEdit> = kept?.edits ?? [];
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

  const keep = () => device.keep({ clientId, historyId, nextNumber, edits });

  const oldestOpenEdit = (): number =>
    edits.find(({ state }) => state !== "saved")?.edit.number ?? nextNumber;

  function preview(list: ReadonlyArray<OpenEdit>): void {
    const proposals = list.map(({ edit }) => ({
      author: { id: author },
      oldestOpenEdit: 1,
      edit,
    }));

    const output = ask(core, { case: "preview", value: { proposals } });

    if (output.case !== "done") {
      throw new Broken(`the core does not show the open edits: ${output.case}`);
    }
  }

  function readShown(): Array<CanvasObject> {
    const shown: Array<CanvasObject> = [];

    for (let page = 0; ; page += 1) {
      const output = ask(core, { case: "read", value: { copy: StateCopy.shown, page } });

      if (output.case !== "shown") {
        throw new Broken(`the core does not show its objects: ${output.case}`);
      }

      shown.push(...output.value.objects);

      if (!output.value.more) {
        return shown;
      }
    }
  }

  function show(): void {
    if (author !== "") {
      preview(edits);
    }

    objects = readShown();
    announce();
  }

  function send(kind: ClientMessageKind): void {
    const message = encodeClientMessage({ oldestOpenEdit: oldestOpenEdit(), kind });

    if (!message.ok) {
      throw new Broken(`the schema refuses a message: ${message.refusal.field}`);
    }

    connection?.socket?.send(message.bytes);
  }

  async function sendEdits(now: Connection, toSend: ReadonlyArray<OpenEdit>): Promise<void> {
    if (toSend.length === 0) {
      return;
    }

    edits = edits.map(({ edit, state }) => ({ edit, state: state === "open" ? "sent" : state }));
    await keep();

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

  function end(number: number, how: EditEnd): void {
    ends.set(number, how);
    edits = edits.filter(({ edit }) => edit.number !== number);
  }

  async function startAgain(): Promise<void> {
    core = await openCore();
    position = 0;
    ends.clear();

    for (const { edit, state } of edits) {
      end(edit.number, { state: state === "open" ? "not sent" : "unknown" });
    }
  }

  async function welcome(now: Connection, value: Welcome): Promise<void> {
    const isOther =
      (clientId !== "" && clientId !== value.clientId) ||
      (historyId !== "" && historyId !== value.historyId);

    if (isOther) {
      await startAgain();
      nextNumber = clientId === value.clientId ? nextNumber : 1;
    }

    ({ clientId, historyId } = value);
    author = value.you.id;
    now.state = "live";
    now.newest = value.position;
    await keep();
    show();
    await sendEdits(
      now,
      edits.filter(({ state }) => state !== "saved"),
    );
  }

  async function loadEntries({ after, entries }: Entries): Promise<void> {
    if (after !== position) {
      throw new Broken(`the next entries follow ${after}, and this tab has ${position}`);
    }

    const output = ask(core, { case: "load", value: { after, entries } });

    if (output.case !== "done") {
      throw new Broken(`the core does not take the entries after ${after}`);
    }

    for (const [index, bytes] of entries.entries()) {
      const entry = decodeEntry(bytes);

      if (entry.ok && entry.value.clientId === clientId) {
        const { editNumber, digest: saved } = entry.value;
        const mine = edits.find(({ edit }) => edit.number === editNumber);

        if (mine !== undefined && isSame(mine.edit.digest, saved)) {
          end(editNumber, { state: "saved", position: after + index + 1 });
        }
      }
    }

    position += entries.length;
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

  async function add(number: number, next: ReadonlyArray<OpenEdit>): Promise<void> {
    const before = edits;

    try {
      preview(next);
    } catch (error) {
      await startOver();
      throw new Broken("the core does not take the edit", { cause: error });
    }

    edits = next;
    nextNumber = number + 1;
    ends.delete(number);

    try {
      await keep();
    } catch (error) {
      edits = before;
      show();
      throw new Broken("the device did not keep the edit", { cause: error });
    }

    show();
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

  async function take(now: Connection, kind: ServerMessageKind): Promise<void> {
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
      case "compressed":
      case "drag":
      case "unknown":
        break;
    }
  }

  async function receive(now: Connection, bytes: Uint8Array): Promise<void> {
    if (connection !== now) {
      return;
    }

    try {
      const message = decodeServerMessage(bytes);

      if (!message.ok) {
        throw new Broken(`a message from the server cannot be read: ${message.refusal.reason}`);
      }

      await take(now, message.value.kind);
    } catch (error) {
      report(new Broken("the tab starts again from the first entry", { cause: error }));
      await startOver();
    }
  }

  async function startOver(): Promise<void> {
    const last = connection;

    core = await openCore();
    position = 0;
    last?.socket?.close();

    if (last !== undefined) {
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
    dial();
  }

  function dial(): void {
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
    now.socket = connect({
      opened: () => {
        void inTurn(async () => {
          if (connection === now) {
            const history = position === 0 ? "" : historyId;

            send({ case: "hello", value: { protocol, clientId, historyId: history, position } });
          }
        });
      },
      received: (bytes) => {
        void inTurn(() => receive(now, bytes));
      },
      closed: () => {
        hangUp(now);
      },
    });
    void waitFor(now, () => now.state === "hello");
    announce();
  }

  dial();

  function connectionState(): Picture["connection"] {
    if (connection === undefined) {
      return "offline";
    }

    return connection.state === "live" && position >= connection.newest ? "live" : "hello";
  }

  return {
    picture: () => ({
      connection: connectionState(),
      objects,
      open: edits.map(({ edit, state }) => ({ number: edit.number, state })),
    }),
    edit: (number) =>
      ends.get(number) ??
      edits.filter(({ edit }) => edit.number === number).map(({ state }) => ({ state }))[0],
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
        const next: ReadonlyArray<OpenEdit> = [...edits, { edit, state: "open" }];

        await add(number, next);
        await sendNew(number);

        return number;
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
