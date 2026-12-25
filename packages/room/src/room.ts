import {
  ask,
  type Core,
  type CoreOutputKind,
  DropReason,
  type Proposal,
  type Released,
} from "@sanguine.build/core";
import type { Claim, Journal } from "@sanguine.build/journal";
import {
  type Answer,
  type Author,
  type ClientMessage,
  decodeClientMessage,
  type Hello,
  ReconnectReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import { maxConnections, silenceMs } from "./budget.ts";
import { type Clock, later, withOwnSignals } from "./clock.ts";
import { type BatchState, stillOwns, store } from "./commit.ts";
import { relayDrags } from "./drags.ts";
import { explainFormat } from "./format.ts";
import { inPieces, takeGroup, type Waiting } from "./groups.ts";
import { Broken, encode, sharePieces } from "./sending.ts";
import { newTimes } from "./times.ts";
import { answerFromLog, blame, nameOf, type Traps } from "./traps.ts";
import { openReader, type Reader } from "./window.ts";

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
  /** Eight random bytes that no page can guess, for `Mark`. */
  readonly newMark: () => Uint8Array;
  readonly clock: Clock;
  readonly report: (problem: Problem) => void;
};

/** One connection, as the network gives it. `close` can be called more than once. */
export type Peer = {
  /** Who is on this connection. The host knows it, and no message of the client can change it. */
  readonly author: Author;
  /** Several peers get the same bytes, so nobody may change them. */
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
}

type Held = Pick<Proposal, "edit" | "oldestOpenEdit"> & { bytes: number };

type Connection = {
  peer: Peer;
  state: "hello" | "joining" | "live" | "offline";
  client: string;
  hasDropped: boolean;
  reader: Reader | undefined;
  held: Array<Held>;
  stopWaiting: () => void;
};

type Submission = Waiting & { from: Connection };

type Decision = { released: Released | undefined; isOwner: boolean };

const nothing: Decision = { released: undefined, isOwner: false };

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
  const refusals: Array<{ to: Connection; value: Answer }> = [];
  const stopped = new AbortController();
  const { promise: ended, resolve: end } = Promise.withResolvers<undefined>();

  let state: RoomState = "serving";
  let isDeciding = false;

  const report = (error: Error) => {
    host.report({ canvas, error });
  };

  function drop(connection: Connection): void {
    if (connection.state === "live") {
      drags.leaves(connection.client);
    }

    connection.state = "offline";
    connection.stopWaiting();
    connection.held.length = 0;
    connections.delete(connection);
    connection.reader?.close();
    connection.peer.close();
  }

  function send(connection: Connection, kind: ServerMessageKind): void {
    sendBytes(connection, encode(kind));
  }

  function sendBytes(connection: Connection, message: Uint8Array): void {
    try {
      connection.peer.send(message);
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
    refusals.length = 0;

    for (const connection of connections) {
      turnAway(connection, ReconnectReason.steppedDown);
    }

    end(undefined);
  }

  function turnAway(connection: Connection, reason: ReconnectReason): void {
    send(connection, { case: "reconnect", value: { reason } });
    drop(connection);
  }

  const pieces = sharePieces(log, () =>
    connections.values().some(({ reader }) => reader?.isBehind() === true),
  );

  function tell(
    { reader }: Connection,
    answers: ReadonlyArray<Answer>,
    isMine: (index: number) => boolean,
    before: number,
  ): void {
    let decided = before;

    for (const [index, value] of answers.entries()) {
      if (value.outcome.case === "saved") {
        decided = Math.max(decided, value.outcome.value.position);
      } else if (isMine(index)) {
        reader?.answerAfter(decided, value);
      }
    }

    reader?.more();

    for (const [index, value] of answers.entries()) {
      if (isSaved(value) && isMine(index)) {
        reader?.answer(value);
      }
    }
  }

  function release({ answers, toSend }: Released, group: ReadonlyArray<Submission>): void {
    if (answers.length !== group.length) {
      throw new Broken(`the core gave ${answers.length} answers to ${group.length} edits`);
    }

    const before = log.length;

    log.push(...(toSend?.entries ?? []));

    for (const connection of connections) {
      if (connection.state === "live") {
        tell(connection, answers, (index) => group[index]?.from === connection, before);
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

  async function answerNext(): Promise<void> {
    const repeated = refusals.splice(0);
    const decided: Array<{ released: Released; group: ReadonlyArray<Submission> }> = [];
    let isConfirmed = false;

    while (waiting.length > 0 && !isConfirmed) {
      const group = takeGroup(waiting);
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

    for (const { to, value } of repeated) {
      to.reader?.answerAfter(log.length, value);
      to.reader?.more();
    }
  }

  async function answerAll(): Promise<void> {
    if (isDeciding) {
      return;
    }

    isDeciding = true;

    try {
      while (waiting.length > 0 || refusals.length > 0) {
        await answerNext();
      }
    } catch (error) {
      report(new Broken(`the room "${canvas}" stopped`, { cause: error }));
      stepDown();
    } finally {
      isDeciding = false;
    }
  }

  const drags = relayDrags(clock, stopped.signal, report, (client) => {
    const readers = [...connections].flatMap((each) =>
      each.state === "live" && each.client !== client && each.reader !== undefined
        ? [each.reader.openRound()]
        : [],
    );

    return {
      count: readers.length,
      send: (message) => {
        for (const send of readers) {
          send(message);
        }
      },
    };
  });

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

    const live = connections.values().filter((each) => each.state === "live");

    if (Array.from(live).length >= maxConnections) {
      turnAway(connection, ReconnectReason.full);

      return;
    }

    connection.client = client;
    connection.state = "live";
    connection.reader = openReader(after, {
      ...{ pieces, clock, newMark: host.newMark },
      write: (message) => {
        sendBytes(connection, message);
      },
      isSilent: () => {
        turnAway(connection, ReconnectReason.tooSlow);
      },
    });
    connection.reader.begin({
      case: "welcome",
      value: {
        ...{ you: connection.peer.author, clientId: client },
        ...{ historyId: claim.history, position: log.length },
      },
    });
  }

  function takeEdit(connection: Connection, { edit, oldestOpenEdit, bytes }: Held): void {
    const { clientId, number } = edit;
    const outcome = answerFromLog(traps, edit, log);

    if (outcome?.case === "saved") {
      connection.reader?.expectAnswer();
      connection.reader?.answer({ clientId, editNumber: number, outcome });
    } else if (outcome !== undefined) {
      connection.reader?.expectAnswer();
      refusals.push({ to: connection, value: { clientId, editNumber: number, outcome } });
      void answerAll();
    } else if (traps.blocked.has(clientId)) {
      connection.hasDropped = true;
    } else if (connection.hasDropped) {
      drop(connection);
    } else {
      const proposal = { author: connection.peer.author, oldestOpenEdit, edit };
      const isAlone = traps.alone.has(nameOf(edit));

      connection.reader?.expectAnswer();
      waiting.push({ proposal, bytes: isAlone ? Infinity : bytes, from: connection });
      void answerAll();
    }
  }

  function takeHeld(connection: Connection): void {
    while (connection.reader?.takesEdit() === true) {
      const next = connection.held.shift();

      if (next === undefined) {
        return;
      }

      takeEdit(connection, next);
    }
  }

  function take(connection: Connection, { kind, oldestOpenEdit }: ClientMessage, bytes: number) {
    if (kind.case === "hello" && connection.state === "hello" && kind.value.protocol === protocol) {
      connection.state = "joining";
      connection.stopWaiting();
      admit(connection, kind.value).catch((error: unknown) => {
        report(new Broken("a client could not join", { cause: error }));
        drop(connection);
      });
    } else if (kind.case === "drag" && connection.state === "live") {
      const [author, clientId] = [connection.peer.author, connection.client];

      drags.take({ author, clientId, drag: kind.value }, bytes);
    } else if (kind.case === "ping" && connection.state === "live") {
      connection.reader?.pong();
    } else if (kind.case === "mark" && connection.reader?.confirm(kind.value.bytes) === true) {
      takeHeld(connection);
    } else if (
      kind.case === "edit" &&
      connection.state === "live" &&
      kind.value.clientId === connection.client
    ) {
      drags.passedBy(kind.value);
      connection.held.push({ edit: kind.value, oldestOpenEdit, bytes });
      takeHeld(connection);
    } else if (kind.case !== "drag") {
      drop(connection);
    }
  }

  return {
    state: () => state,
    ended,
    stepDown,
    join: (peer) => {
      const connection: Connection = {
        ...{ peer, state: "hello", client: "", hasDropped: false, reader: undefined, held: [] },
        stopWaiting: () => {},
      };

      const early = connections.values().filter((each) => each.state !== "live");

      if (state === "stepped down") {
        drop(connection);
      } else if (Array.from(early).length >= maxConnections) {
        turnAway(connection, ReconnectReason.full);
      } else {
        connection.stopWaiting = later(clock, silenceMs, () => {
          drop(connection);
        });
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
