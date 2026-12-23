import { ask, type Core } from "@sanguine.build/core";
import type { Claim, Journal } from "@sanguine.build/journal";
import {
  type Answer,
  type ClientMessage,
  type CoreOutputKind,
  decodeClientMessage,
  DropReason,
  encodeServerMessage,
  type Hello,
  type Proposal,
  ReconnectReason,
  RefusalReason,
  type Released,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import { type BatchState, type Clock, store } from "./commit.ts";
import { fitsAlone, inPieces, takeGroup, type Waiting } from "./groups.ts";
import { blame, nameOf, type Traps } from "./traps.ts";

export type { Clock } from "./commit.ts";

const protocol = 1;

export type RoomState = "serving" | BatchState | "stepped down";

/** Which client ids the server gave out. An id is stored before anyone hears it. */
export interface Clients {
  readonly remember: (canvas: string, client: string) => Promise<void>;
  readonly knows: (canvas: string, client: string) => Promise<boolean>;
}

export type Host = {
  readonly journal: Journal;
  readonly clients: Clients;
  readonly openCore: () => Promise<Core>;
  readonly newId: () => string;
  readonly clock: Clock;
  readonly report: (problem: Error) => void;
};

/** One connection, as the network gives it. `close` can be called more than once. */
export type Peer = {
  readonly author: string;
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

type Connection = { peer: Peer; state: "hello" | "joining" | "live" | "offline"; client: string };

class Broken extends Error {
  override readonly name = "Broken";
}

const isSaved = ({ outcome }: Answer): boolean => outcome.case === "saved";

/** Claims first and reads second (O1). */
export async function openRoom(canvas: string, host: Host, traps: Traps): Promise<Room> {
  const claim = await host.journal.claim(canvas);
  const reading = await host.journal.read(canvas, claim.history, 0);

  if (reading.tag !== "entries") {
    throw new Broken(`the log of "${canvas}" is not complete: ${reading.tag}`);
  }

  const core = await host.openCore();
  const log = reading.entries.map(({ entry }) => entry);

  for (const value of inPieces(0, log)) {
    const output = ask(core, { case: "load", value });

    if (output.case !== "done") {
      throw new Broken(`the core does not take the log of "${canvas}" after ${value.after}`);
    }
  }

  return runRoom({ canvas, claim, core, log, host, traps });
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
  const { journal, clients, newId, clock, report } = host;
  const connections = new Set<Connection>();
  const waiting: Array<Waiting> = [];
  const stopped = new AbortController();
  const { promise: ended, resolve: end } = Promise.withResolvers<undefined>();

  let state: RoomState = "serving";
  let isDeciding = false;

  function drop(connection: Connection): void {
    connection.state = "offline";
    connections.delete(connection);
    connection.peer.close();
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

  function tell(connection: Connection, answers: ReadonlyArray<Answer>, before: number): void {
    const mine = answers.filter(({ clientId }) => clientId === connection.client);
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

  function release({ answers, toSend }: Released): void {
    const before = log.length;

    log.push(...(toSend?.entries ?? []));

    for (const connection of connections) {
      if (connection.state === "live") {
        tell(connection, answers, before);
      }
    }
  }

  function releaseFrom(output: CoreOutputKind): void {
    if (output.case !== "released") {
      throw new Broken(`the core gave ${output.case} and no answers`);
    }

    release(output.value);
  }

  function askToDecide(proposals: ReadonlyArray<Proposal>): CoreOutputKind {
    const edits = proposals.map(({ edit }) => edit);

    try {
      const output = ask(core, { case: "decide", value: { proposals } });

      for (const edit of edits) {
        traps.alone.delete(nameOf(edit));
      }

      return output;
    } catch (error) {
      blame(traps, edits, log);
      throw error;
    }
  }

  async function decide(proposals: ReadonlyArray<Proposal>): Promise<void> {
    const output = askToDecide(proposals);

    if (output.case !== "toStore") {
      releaseFrom(output);

      return;
    }

    const { expectedHead, entries } = output.value;
    const head = expectedHead + entries.length;

    const outcome = await store(
      journal,
      {
        ...{ canvas, history: claim.history, fence: claim.fence },
        ...{ expectedHead, batchId: newId(), entries },
      },
      clock,
      stopped.signal,
      (next) => {
        state = stopped.signal.aborted ? state : next;
      },
    );

    if (stopped.signal.aborted) {
      return;
    }

    switch (outcome.tag) {
      case "stored":
        releaseFrom(ask(core, { case: "stored", value: { head: outcome.head } }));
        state = "serving";
        break;
      case "stepped down":
        stepDown();
        break;
      case "not stored":
        if (outcome.tooLarge && proposals.length > 1) {
          ask(core, { case: "dropped", value: { head, reason: DropReason.forget } });
          waiting.unshift(...proposals.map((proposal) => ({ proposal, bytes: Infinity })));
        } else {
          const reason =
            outcome.reason === "too_large" ? DropReason.tooLarge : DropReason.unavailable;

          releaseFrom(ask(core, { case: "dropped", value: { head, reason } }));
        }

        state = "serving";
        break;
    }
  }

  async function decideAll(): Promise<void> {
    if (isDeciding) {
      return;
    }

    isDeciding = true;

    try {
      while (waiting.length > 0) {
        await decide(takeGroup(waiting));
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
        ...{ you: { id: connection.peer.author }, clientId: client },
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
    } else if (
      kind.case === "edit" &&
      connection.state === "live" &&
      kind.value.clientId === connection.client
    ) {
      const { clientId, number } = kind.value;
      const proposal = { author: { id: connection.peer.author }, oldestOpenEdit, edit: kind.value };

      if (traps.refused.has(nameOf(kind.value))) {
        const outcome = { case: "refused", value: { reason: RefusalReason.trapped } } as const;

        send(connection, { case: "answer", value: { clientId, editNumber: number, outcome } });
      } else if (fitsAlone(proposal)) {
        waiting.push({ proposal, bytes: traps.alone.has(nameOf(kind.value)) ? Infinity : bytes });
        void decideAll();
      } else {
        drop(connection);
      }
    } else if (kind.case !== "drag") {
      drop(connection);
    }
  }

  return {
    state: () => state,
    ended,
    stepDown,
    join: (peer) => {
      const connection: Connection = { peer, state: "hello", client: "" };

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
