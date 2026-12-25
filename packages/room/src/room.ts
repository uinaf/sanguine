import {
  ask,
  type Core,
  type CoreOutputKind,
  DropReason,
  type Released,
} from "@sanguine.build/core";
import type { Claim, EditId, Journal, Known, Owner } from "@sanguine.build/journal";
import {
  type Answer,
  type Author,
  type ClientMessage,
  decodeClientMessage,
  encodeServerMessage,
  type Hello,
  ReconnectReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import { backlog } from "./budget.ts";
import { type Clock, withOwnSignals } from "./clock.ts";
import { type BatchState, stillOwns, store } from "./commit.ts";
import { explainFormat } from "./format.ts";
import { inPieces, takeGroup, type Waiting } from "./groups.ts";
import { newShares } from "./shares.ts";
import { newTimes } from "./times.ts";
import { answerFromLog, blame, nameOf, type Traps } from "./traps.ts";

export type { Clock } from "./clock.ts";

const protocol = 2;

export type RoomState = "serving" | BatchState | "stepped down";

/** Which client ids the server gave out. An id is stored before anyone hears it. */
export interface Clients {
  readonly remember: (canvas: string, client: string) => Promise<void>;
  readonly knows: (canvas: string, client: string) => Promise<boolean>;
}

/** What went wrong and goes to the operator. The error alone does not say where. */
export type Problem = { canvas: string; error: Error };

export type Host = {
  readonly journal: Journal;
  readonly clients: Clients;
  readonly openCore: () => Promise<Core>;
  readonly newId: () => string;
  readonly clock: Clock;
  readonly report: (problem: Problem) => void;
};

/** One connection, as the network gives it. `close` can be called more than once. */
export type Peer = {
  /** Who is on this connection. The host knows it, and no message of the client can change it. */
  readonly author: Author;
  readonly send: (message: Uint8Array) => void;
  readonly close: () => void;
};

export type Seat = {
  readonly receive: (message: Uint8Array) => void;
  readonly leave: () => void;
};

export interface Room {
  readonly state: () => RoomState;
  readonly join: (peer: Peer) => Seat;
  /** Ends the room. Nobody hears "refused", because the last batch may still be stored. */
  readonly stepDown: () => void;
  readonly ended: Promise<void>;
  readonly door: Door;
}

/** The save of an artifact: one entry for its log, with the id by which `find` knows it. */
export type Sending = {
  readonly log: string;
  readonly expectedHead: number;
  readonly entry: Uint8Array;
  readonly edit: EditId & Known;
};

/** What the saves of artifacts get from the room, which alone has the claim of the canvas. */
export type Door = {
  readonly owner: Owner;
  /** Ends when the claim is lost or the room stops. Drop everything that is not sent then (O8). */
  readonly ended: AbortSignal;
  readonly isOpen: () => boolean;
  /** Returns when the claim holds or the room has ended, so look at `ended` after it (J8). */
  readonly renew: () => Promise<void>;
  /**
   * Calls `commit` before its first `await`, and returns only what is final. The saves of one
   * artifact take turns: a wrong `expectedHead` means that somebody else writes, and ends the room.
   */
  readonly send: (sending: Sending) => Promise<"stored" | "too large" | "stepped down">;
};

type Connection = {
  peer: Peer;
  state: "hello" | "joining" | "live" | "offline";
  client: string;
  hasDropped: boolean;
  /** An edit did not fit, so the later ones wait too. The page sends them all again. */
  isFull: boolean;
};

type Submission = Waiting & { from: Connection; readonly name: string; readonly free: () => void };

type Refusal = { to: Connection; readonly value: Answer; readonly free: () => void };

type Decision = { released: Released | undefined; isOwner: boolean };

const nobody: Peer = { author: { id: "" }, send: () => {}, close: () => {} };

const nothing: Decision = { released: undefined, isOwner: false };

class Broken extends Error {
  override readonly name = "Broken";
}

const isSaved = ({ outcome }: Answer): boolean => outcome.case === "saved";

function releasedFrom(output: CoreOutputKind): Released {
  if (output.case !== "released") {
    throw new Broken(`the core gave ${output.case} and no answers`);
  }

  return output.value;
}

async function readLog(
  { journal, clock }: Host,
  canvas: string,
  { history, fence }: Claim,
): Promise<Array<Uint8Array> | undefined> {
  const log: Array<Uint8Array> = [];
  const { signal } = new AbortController();

  for (;;) {
    const reading = await journal.read({ canvas, log: "", history, fence }, log.length);

    if (reading.tag === "other_fence") {
      return undefined;
    }

    if (reading.tag !== "entries") {
      throw new Broken(`the log of "${canvas}" is not complete: ${reading.tag}`);
    }

    for (const { entry } of reading.entries) {
      log.push(entry);
    }

    const problem = explainFormat(log);

    if (problem !== null) {
      throw new Broken(problem);
    }

    if (log.length >= reading.head) {
      return log;
    }

    await clock.sleep(0, signal);
  }
}

/** Claims first and reads second (O1). */
export async function openRoom(canvas: string, host: Host, traps: Traps): Promise<Room> {
  const claim = await host.journal.claim(canvas);
  const known = await readLog(host, canvas, claim);
  const core = await host.openCore();
  const log = known ?? [];

  for (const value of inPieces(0, log)) {
    const output = ask(core, { case: "load", value });

    if (output.case !== "done") {
      throw new Broken(`the core does not take the log of "${canvas}" after ${value.after}`);
    }
  }

  const room = runRoom({ canvas, claim, core, log, host, traps });

  if (known === undefined) {
    room.stepDown();
  }

  return room;
}

type Start = {
  canvas: string;
  claim: Claim;
  core: Core;
  log: Array<Uint8Array>;
  host: Host;
  traps: Traps;
};

function runRoom({ canvas, claim, core, log, host, traps }: Start): Room {
  const { journal, clients, newId } = host;
  const owner = { canvas, history: claim.history, fence: claim.fence };
  const clock = withOwnSignals(host.clock);
  const nextTime = newTimes(clock.now, log);
  const connections = new Set<Connection>();
  const waiting: Array<Submission> = [];
  const waitingByName = new Map<string, Submission>();
  const refusals = new Map<string, Refusal>();
  const shares = newShares();
  const stopped = new AbortController();
  const { promise: ended, resolve: end } = Promise.withResolvers<undefined>();

  let state: RoomState = "serving";
  let isDeciding = false;

  const report = (error: Error) => {
    host.report({ canvas, error });
  };

  function drop(connection: Connection): void {
    const { peer } = connection;

    connection.state = "offline";
    connection.peer = nobody;
    connections.delete(connection);
    peer.close();
  }

  function send(connection: Connection, kind: ServerMessageKind): void {
    const message = encodeServerMessage({ kind });

    if (!message.ok) {
      throw new Broken(`the room made a message that the schema refuses: ${message.refusal.field}`);
    }

    try {
      connection.peer.send(message.bytes);
    } catch (error) {
      report(new Broken("a connection did not take a message", { cause: error }));
      drop(connection);
    }
  }

  function stepDown(): void {
    if (state === "stepped down") {
      return;
    }

    state = "stepped down";
    stopped.abort();
    waiting.length = 0;
    waitingByName.clear();
    refusals.clear();

    for (const connection of connections) {
      send(connection, { case: "reconnect", value: { reason: ReconnectReason.steppedDown } });
      drop(connection);
    }

    end(undefined);
  }

  function sendEntries(connection: Connection, after: number, upTo: number): void {
    for (const value of inPieces(after, log.slice(after, upTo))) {
      send(connection, { case: "entries", value });
    }
  }

  function tell(
    connection: Connection,
    answers: ReadonlyArray<Answer>,
    group: ReadonlyArray<Submission>,
    before: number,
  ): void {
    const mine = answers.filter((_, index) => group[index]?.from === connection);
    let sent = before;
    let decided = before;

    for (const value of answers) {
      if (value.outcome.case === "saved") {
        decided = Math.max(decided, value.outcome.value.position);
      } else if (mine.includes(value)) {
        sendEntries(connection, sent, decided);
        sent = decided;
        send(connection, { case: "answer", value });
      }
    }

    sendEntries(connection, sent, log.length);

    for (const value of mine.filter(isSaved)) {
      send(connection, { case: "answer", value });
    }
  }

  function release({ answers, toSend }: Released, group: ReadonlyArray<Submission>): void {
    if (answers.length !== group.length) {
      throw new Broken(`the core gave ${answers.length} answers to ${group.length} edits`);
    }

    const before = log.length;

    log.push(...(toSend?.entries ?? []));

    for (const { free } of group) {
      free();
    }

    for (const connection of connections) {
      if (connection.state === "live") {
        tell(connection, answers, group, before);
      }
    }
  }

  function askToDecide(group: ReadonlyArray<Submission>): CoreOutputKind {
    const proposals = group.map(({ proposal }) => proposal);
    const edits = proposals.map(({ edit }) => edit);

    try {
      const output = ask(core, { case: "decide", value: { proposals, savedAt: nextTime() } });

      for (const edit of edits) {
        traps.alone.delete(nameOf(edit));
      }

      return output;
    } catch (error) {
      blame(traps, edits);
      throw error;
    }
  }

  async function decide(group: ReadonlyArray<Submission>): Promise<Decision> {
    const output = askToDecide(group);

    if (output.case !== "toStore") {
      return { released: releasedFrom(output), isOwner: false };
    }

    const { expectedHead, entries } = output.value;
    const head = expectedHead + entries.length;

    const outcome = await store(
      journal,
      { ...owner, log: "", expectedHead, batchId: newId(), entries },
      clock,
      stopped.signal,
      (next) => {
        state = stopped.signal.aborted ? state : next;
      },
    );

    if (stopped.signal.aborted || outcome.tag === "stepped down") {
      stepDown();

      return nothing;
    }

    state = "serving";

    if (outcome.tag === "stored") {
      const output = ask(core, { case: "stored", value: { head: outcome.head } });

      return { released: releasedFrom(output), isOwner: true };
    }

    if (group.length > 1) {
      ask(core, { case: "dropped", value: { head, reason: DropReason.forget } });
      waiting.unshift(...group.map((each) => ({ ...each, bytes: Infinity })));

      for (const each of waiting.slice(0, group.length)) {
        if (!waitingByName.has(each.name)) {
          waitingByName.set(each.name, each);
        }
      }

      return nothing;
    }

    const dropped = ask(core, { case: "dropped", value: { head, reason: DropReason.tooLarge } });

    return { released: releasedFrom(dropped), isOwner: false };
  }

  async function confirmClaim(): Promise<void> {
    if (!(await stillOwns(journal, owner, clock, stopped.signal))) {
      stepDown();
    }
  }

  async function sendSave({ log: artifact, expectedHead, entry, edit }: Sending) {
    if (artifact === "") {
      throw new Error("a save names no artifact, and the log without a name is the canvas");
    }

    const { tag } = await store(
      journal,
      { ...owner, log: artifact, expectedHead, batchId: newId(), entries: [entry], edits: [edit] },
      clock,
      stopped.signal,
      () => {},
    );

    if (tag === "stepped down") {
      stepDown();
    }

    return tag;
  }

  async function answerNext(): Promise<void> {
    const repeated = [...refusals.values()];

    refusals.clear();

    const decided: Array<{ released: Released; group: ReadonlyArray<Submission> }> = [];
    let isConfirmed = false;

    while (waiting.length > 0 && !isConfirmed) {
      const group = takeGroup(waiting);

      for (const each of group) {
        if (waitingByName.get(each.name) === each) {
          waitingByName.delete(each.name);
        }
      }

      const { released, isOwner } = await decide(group);

      isConfirmed = isOwner;

      if (released !== undefined && decided.length === 0 && released.answers.every(isSaved)) {
        release(released, group);
      } else if (released !== undefined) {
        decided.push({ released, group });
      }
    }

    if (!isConfirmed && decided.length + repeated.length > 0) {
      await confirmClaim();
    }

    if (stopped.signal.aborted) {
      return;
    }

    for (const { released, group } of decided) {
      release(released, group);
    }

    for (const { to, value, free } of repeated) {
      free();

      if (to.state === "live") {
        send(to, { case: "answer", value });
      }
    }
  }

  async function answerAll(): Promise<void> {
    if (isDeciding) {
      return;
    }

    isDeciding = true;

    try {
      while (waiting.length > 0 || refusals.size > 0) {
        await answerNext();
      }
    } catch (error) {
      report(new Broken(`the room "${canvas}" stopped`, { cause: error }));
      stepDown();
    } finally {
      isDeciding = false;
    }
  }

  async function admit(connection: Connection, hello: Hello): Promise<void> {
    const isKnown = hello.clientId !== "" && (await clients.knows(canvas, hello.clientId));
    const client = isKnown ? hello.clientId : newId();

    if (!isKnown) {
      await clients.remember(canvas, client);
    }

    if (connection.state !== "joining") {
      return;
    }

    const after = hello.historyId === claim.history ? hello.position : 0;

    if (after > log.length) {
      drop(connection);

      return;
    }

    for (const older of connections) {
      if (older !== connection && older.client === client) {
        drop(older);
      }
    }

    connection.client = client;
    connection.state = "live";
    send(connection, {
      case: "welcome",
      value: {
        ...{ you: connection.peer.author, clientId: client },
        ...{ historyId: claim.history, position: log.length },
      },
    });

    sendEntries(connection, after, log.length);
  }

  function take(connection: Connection, { kind, oldestOpenEdit }: ClientMessage, bytes: number) {
    if (kind.case === "hello" && connection.state === "hello" && kind.value.protocol === protocol) {
      connection.state = "joining";
      admit(connection, kind.value).catch((error: unknown) => {
        report(new Broken("a client could not join", { cause: error }));
        drop(connection);
      });
    } else if (kind.case === "ping" && connection.state === "live") {
      send(connection, { case: "pong", value: {} });
    } else if (
      kind.case === "edit" &&
      connection.state === "live" &&
      kind.value.clientId === connection.client
    ) {
      const { clientId, number } = kind.value;
      const proposal = { author: connection.peer.author, oldestOpenEdit, edit: kind.value };

      const name = nameOf(kind.value);
      const outcome = answerFromLog(traps, kind.value, log);
      const same = waitingByName.get(name);
      const refusal = refusals.get(name);

      if (outcome?.case === "saved") {
        send(connection, { case: "answer", value: { clientId, editNumber: number, outcome } });
      } else if (same !== undefined) {
        same.from = connection;
      } else if (refusal !== undefined) {
        refusal.to = connection;
      } else if (outcome === undefined && traps.blocked.has(clientId)) {
        connection.hasDropped = true;
      } else if (outcome === undefined && connection.hasDropped) {
        drop(connection);
      } else if (!connection.isFull) {
        const size = outcome === undefined ? bytes : 0;
        const free = shares.take(clientId, size + backlog.eachBytes);

        if (free === undefined) {
          connection.isFull = true;
        } else if (outcome === undefined) {
          const isAlone = traps.alone.has(name);

          const next = {
            proposal,
            bytes: isAlone ? Infinity : bytes,
            from: connection,
            name,
            free,
          };

          waiting.push(next);
          waitingByName.set(name, next);
        } else {
          const value = { clientId, editNumber: number, outcome };

          refusals.set(name, { to: connection, value, free });
        }
      }

      void answerAll();
    } else if (kind.case !== "drag") {
      drop(connection);
    }
  }

  return {
    state: () => state,
    ended,
    stepDown,
    door: {
      ...{ owner, ended: stopped.signal, renew: confirmClaim, send: sendSave },
      isOpen: () => !stopped.signal.aborted,
    },
    join: (peer) => {
      const connection: Connection = {
        peer,
        state: "hello",
        client: "",
        hasDropped: false,
        isFull: false,
      };

      if (state === "stepped down") {
        drop(connection);
      } else {
        connections.add(connection);
      }

      return {
        receive: (bytes) => {
          if (connection.state === "offline") {
            return;
          }

          const message = decodeClientMessage(bytes);

          if (message.ok) {
            take(connection, message.value, bytes.length);
          } else {
            drop(connection);
          }
        },
        leave: () => {
          drop(connection);
        },
      };
    },
  };
}
