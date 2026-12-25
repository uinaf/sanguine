import {
  ask,
  type Core,
  type CoreOutputKind,
  DropReason,
  Fault,
  type Released,
  requireSameVersion,
} from "@sanguine.build/core";
import type { Claim, EditId, Journal, Known, Owner } from "@sanguine.build/journal";
import {
  type Answer,
  type AnswerOutcome,
  type ClientMessage,
  decodeClientMessage,
  type Edit,
  type Hello,
  ReconnectReason,
  type RunRequestKind,
  type Sender,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import { backlog, heldPeople } from "./budget.ts";
import { type Clock, withOwnSignals } from "./clock.ts";
import { type BatchState, stillOwns, store } from "./commit.ts";
import { relayDrags } from "./drags.ts";
import { explainFormat } from "./format.ts";
import { inPieces, takeGroup, type Waiting } from "./groups.ts";
import { findWrongBatch } from "./match.ts";
import { countsTo, forgetOldRuns } from "./restored.ts";
import { Broken, encode, sharePieces } from "./sending.ts";
import { type Cost, type Debtor, newDebts } from "./debts.ts";
import { newShares } from "./shares.ts";
import { newTimes } from "./times.ts";
import {
  answerFromLog,
  blame,
  findInLog,
  hold,
  isEntryFor,
  letGo,
  nameOf,
  type Traps,
} from "./traps.ts";
import { type Line, newTurns } from "./turns.ts";

export type { Clock } from "./clock.ts";

const protocol = 4;

export type RoomState = "serving" | BatchState | "stepped down";

/**
 * Which client ids the server gave out, and to whom. An id is stored before anyone hears it. An
 * agent keeps its id over its runs, and for anybody else the id is unknown.
 */
export interface Clients {
  readonly remember: (canvas: string, client: string, sender: Sender) => Promise<void>;
  readonly knows: (canvas: string, client: string, sender: Sender) => Promise<boolean>;
}

/** What went wrong and goes to the operator. The error alone does not say where. */
export type Problem = { canvas: string; error: Error };

export type Host = {
  readonly journal: Journal;
  readonly clients: Clients;
  readonly openCore: () => Promise<Core>;
  readonly newId: () => string;
  readonly clock: Clock;
  /**
   * Resolves after the host has read its other connections, such as `setImmediate` of Node. A
   * microtask is too early: then one connection holds up all others.
   */
  readonly nextTurn: () => Promise<void>;
  readonly report: (problem: Problem) => void;
};

/** One connection, as the network gives it. `close` can be called more than once. */
export type Peer = {
  /**
   * Who is on this connection. The host knows it, and no message of the client can change it. An
   * agent says in each edit in which run it acts, and the core checks that.
   */
  readonly sender: Sender;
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
  isFull: boolean;
  isHeld: boolean;
  line: Line | undefined;
  debtor: Debtor | undefined;
};

type Submission = Waiting & {
  from: Connection;
  readonly name: string;
  readonly free: () => void;
  readonly cost: Cost;
};

type Refusal = { readonly to: Connection; readonly value: Answer; readonly free: () => void };

type Decision = {
  released: Released | undefined;
  isOwner: boolean;
  positions: ReadonlyArray<number>;
};

const nobody: Peer = { sender: { id: "" }, send: () => {}, close: () => {} };

const nothing: Decision = { released: undefined, isOwner: false, positions: [] };

const nameForOperator = ({ clientId, number }: Pick<Edit, "clientId" | "number">): string =>
  `edit ${number} of client "${clientId}"`;

const asksByHand = (
  { sender }: Peer,
  { request, changes }: Edit,
  what: RunRequestKind["case"],
): boolean => sender.agent === undefined && request?.kind.case === what && changes.length === 0;

function findWrong(
  answers: ReadonlyArray<Answer>,
  group: ReadonlyArray<Submission>,
  log: ReadonlyArray<Uint8Array>,
  positions: ReadonlyArray<number> = [],
): string | undefined {
  const pairs = group.map(({ proposal: { edit } }, index) => ({ edit, answer: answers[index] }));

  const areTheirs = pairs.every(
    ({ edit, answer }) => answer?.clientId === edit.clientId && answer.editNumber === edit.number,
  );

  if (answers.length !== group.length || !areTheirs) {
    return "the core answered another edit";
  }

  const areAsNamed = positions.every((position, index) => {
    const outcome = answers[index]?.outcome;

    return position === 0 || (outcome?.case === "saved" && outcome.value.position === position);
  });

  if (!areAsNamed) {
    return "the core stored it and answered something else";
  }

  const areInLog = pairs.every(({ edit, answer }) => {
    if (answer?.outcome.case !== "saved") {
      return true;
    }

    const entry = log[answer.outcome.value.position - 1];

    return entry !== undefined && isEntryFor(entry, edit);
  });

  return areInLog ? undefined : "the core says that it is saved, and the log does not have it";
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

    const problem = explainFormat(log.slice(log.length - reading.entries.length));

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

  requireSameVersion(core);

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
  const refusalsInQuestion = new Map<string, Refusal>();
  const shares = newShares();
  const inThisHistory = forgetOldRuns(claim);
  const stopped = new AbortController();

  const turns = newTurns(host.nextTurn, shares, (problem) => {
    report(problem);
    stepDown();
  });

  const debts = newDebts(clock, shares, (cause) => {
    report(new Broken("the edits that wait cannot go on", { cause }));
    stepDown();
  });

  const { promise: ended, resolve: end } = Promise.withResolvers<undefined>();

  let state: RoomState = "serving";
  let isDeciding = false;

  const report = (error: Error) => {
    host.report({ canvas, error });
  };

  function forgetRefusals(connection: Connection): void {
    for (const list of [refusals, refusalsInQuestion]) {
      for (const [name, { to, free }] of list) {
        if (to === connection) {
          list.delete(name);
          free();
        }
      }
    }
  }

  function drop(connection: Connection): void {
    const { peer } = connection;

    if (connection.state === "live") {
      drags.leaves(connection.client);
    }

    connection.state = "offline";
    connection.peer = nobody;
    connection.line?.close();
    connection.debtor?.close();
    connections.delete(connection);
    forgetRefusals(connection);
    peer.close();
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
    waitingByName.clear();
    refusals.clear();

    for (const connection of connections) {
      send(connection, { case: "reconnect", value: { reason: ReconnectReason.steppedDown } });
      drop(connection);
    }

    end(undefined);
  }

  const piecesOf = sharePieces(log);

  function sendEntries(connection: Connection, after: number, upTo: number): void {
    for (const piece of piecesOf(after, upTo)) {
      sendBytes(connection, piece);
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

  function release(
    { answers, toSend }: Released,
    group: ReadonlyArray<Submission>,
    positions: ReadonlyArray<number>,
  ): void {
    const before = log.length;

    log.push(...(toSend?.entries ?? []));

    const wrong = findWrong(answers, group, log, positions);

    for (const connection of connections) {
      if (connection.state === "live") {
        tell(connection, wrong === undefined ? answers : [], group, before);
      }
    }

    if (wrong !== undefined) {
      setAside(group, wrong);

      return;
    }

    for (const [index, { proposal, free, cost }] of group.entries()) {
      const outcome = answers[index]?.outcome;
      const position = outcome?.case === "saved" ? outcome.value.position : 0;

      free();

      if (outcome?.case !== "refused") {
        cost(position > before ? (log[position - 1]?.length ?? 0) : 0);
      }

      letGo(traps, proposal.edit);
    }
  }

  function answerFound(
    { from, name, free, cost, proposal }: Submission,
    outcome: AnswerOutcome,
  ): void {
    const { clientId, number } = proposal.edit;
    const value = { clientId, editNumber: number, outcome };

    letGo(traps, proposal.edit);
    cost(0);

    if (outcome.case !== "saved") {
      refusals.get(name)?.free();
      refusals.set(name, { to: from, value, free });

      return;
    }

    free();

    if (from.state === "live") {
      send(from, { case: "answer", value });
    }
  }

  function closeCanvas(): void {
    const edits = [...traps.heldBy.values()].map(nameForOperator);

    traps.closed.abort();
    report(
      new Broken(
        `${edits.length} people have edits that this server does not store as they are, so it closes the canvas "${canvas}" until it starts again: ${edits.join(", ")}`,
      ),
    );
    stepDown();
  }

  function forgetWaiting(clientId: string): void {
    const others = waiting.filter(({ proposal }) => proposal.edit.clientId !== clientId);

    for (const { name, proposal, free, cost } of waiting) {
      if (proposal.edit.clientId === clientId) {
        waitingByName.delete(name);
        free();
        cost(0);
      }
    }

    waiting.length = 0;

    for (const each of others) {
      waiting.push(each);
    }
  }

  function holdBack(submission: Submission, why: string): void {
    const { sender, edit } = submission.proposal;
    const known = findInLog(edit, log);

    if (known !== undefined) {
      answerFound(submission, known);

      return;
    }

    submission.free();
    forgetWaiting(edit.clientId);

    for (const connection of connections) {
      connection.isHeld ||= connection.client === edit.clientId;
    }

    if (hold(traps, sender.agent?.personId ?? sender.id, edit)) {
      report(new Broken(`"${canvas}" does not store ${nameForOperator(edit)}: ${why}`));
    }

    if (traps.heldBy.size >= heldPeople) {
      closeCanvas();
    }
  }

  function setAside(group: ReadonlyArray<Submission>, why: string): Decision {
    const [only] = group;

    if (group.length === 1 && only !== undefined) {
      holdBack(only, why);

      return nothing;
    }

    const left = group.filter((each) => {
      const known = findInLog(each.proposal.edit, log);

      if (known !== undefined) {
        answerFound(each, known);
      }

      return known === undefined;
    });

    decideAlone(left);

    return nothing;
  }

  function decided(released: Released, group: ReadonlyArray<Submission>): Decision {
    const wrong = findWrong(released.answers, group, log);

    return wrong === undefined
      ? { released, isOwner: false, positions: [] }
      : setAside(group, wrong);
  }

  function decideAlone(group: ReadonlyArray<Submission>): void {
    waiting.unshift(...group.map((each) => ({ ...each, bytes: Infinity })));

    for (const each of waiting.slice(0, group.length)) {
      if (!waitingByName.has(each.name)) {
        waitingByName.set(each.name, each);
      }
    }
  }

  function askToDecide(group: ReadonlyArray<Submission>, savedAt: number): CoreOutputKind {
    const edits = group.map(({ proposal }) => proposal.edit);

    const proposals = group.map(({ proposal }) => ({
      ...proposal,
      edit: inThisHistory(proposal.edit),
    }));

    try {
      const output = ask(core, { case: "decide", value: { proposals, savedAt } });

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
    const savedAt = nextTime();
    const output = askToDecide(group, savedAt);

    if (output.case === "fault" && output.value === Fault.unreadable) {
      return setAside(group, "the core cannot read it");
    }

    if (output.case !== "toStore") {
      return output.case === "done"
        ? setAside(group, "the core did not answer it")
        : decided(releasedFrom(output), group);
    }

    const { expectedHead, entries, decided: decidedEdits } = output.value;
    const head = expectedHead + entries.length;
    const proposals = group.map(({ proposal }) => proposal);

    const wrong = findWrongBatch(output.value, proposals, savedAt);

    if (wrong !== undefined) {
      ask(core, { case: "dropped", value: { head, reason: DropReason.forget } });

      return setAside(group, wrong);
    }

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

      return {
        released: releasedFrom(output),
        isOwner: true,
        positions: decidedEdits.map(({ position }) => position),
      };
    }

    if (group.length > 1) {
      ask(core, { case: "dropped", value: { head, reason: DropReason.forget } });
      decideAlone(group);

      return nothing;
    }

    const dropped = ask(core, { case: "dropped", value: { head, reason: DropReason.tooLarge } });

    return decided(releasedFrom(dropped), group);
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
    for (const [name, refusal] of refusals) {
      refusalsInQuestion.set(name, refusal);
    }

    refusals.clear();

    const decided: Array<{
      released: Released;
      group: ReadonlyArray<Submission>;
      positions: ReadonlyArray<number>;
    }> = [];

    let isConfirmed = false;

    while (waiting.length > 0 && !isConfirmed) {
      const group = takeGroup(waiting);

      for (const each of group) {
        if (waitingByName.get(each.name) === each) {
          waitingByName.delete(each.name);
        }
      }

      const { released, isOwner, positions } = await decide(group);

      isConfirmed = isOwner;

      if (released !== undefined && decided.length === 0 && released.answers.every(isSaved)) {
        release(released, group, positions);
      } else if (released !== undefined) {
        decided.push({ released, group, positions });
      }
    }

    if (!isConfirmed && decided.length + refusalsInQuestion.size > 0) {
      await confirmClaim();
    }

    if (stopped.signal.aborted) {
      return;
    }

    for (const { released, group, positions } of decided) {
      release(released, group, positions);
    }

    for (const [name, { to, value, free }] of refusalsInQuestion) {
      refusalsInQuestion.delete(name);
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

  const drags = relayDrags(clock, stopped.signal, report, (client) => {
    const readers = [...connections].filter(
      (each) => each.state === "live" && each.client !== client,
    );

    return {
      count: readers.length,
      send: (message) => {
        for (const reader of readers) {
          if (reader.state === "live") {
            sendBytes(reader, message);
          }
        }
      },
    };
  });

  async function admit(connection: Connection, hello: Hello): Promise<void> {
    const { sender } = connection.peer;
    const isKnown = hello.clientId !== "" && (await clients.knows(canvas, hello.clientId, sender));
    const client = isKnown ? hello.clientId : newId();

    if (!isKnown) {
      await clients.remember(canvas, client, sender);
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
        ...{ you: sender, clientId: client },
        ...{ historyId: claim.history, position: log.length },
      },
    });

    sendEntries(connection, after, log.length);
  }

  function take(
    connection: Connection,
    message: ClientMessage,
    bytes: number,
    hasWaited = false,
  ): void {
    const { kind, oldestOpenEdit } = message;

    if (kind.case === "hello" && connection.state === "hello" && kind.value.protocol === protocol) {
      connection.state = "joining";
      admit(connection, kind.value).catch((error: unknown) => {
        report(new Broken("a client could not join", { cause: error }));
        drop(connection);
      });
    } else if (kind.case === "hello" && connection.state === "hello") {
      const isOlder = kind.value.protocol < protocol;
      const reason = isOlder ? ReconnectReason.pageTooOld : ReconnectReason.serverTooOld;

      send(connection, { case: "reconnect", value: { reason } });
      drop(connection);
    } else if (kind.case === "drag" && connection.state === "live") {
      const [sender, clientId] = [connection.peer.sender, connection.client];

      drags.take({ sender, clientId, drag: kind.value }, bytes);
    } else if (kind.case === "ping" && connection.state === "live") {
      send(connection, { case: "pong", value: {} });
    } else if (
      kind.case === "edit" &&
      connection.state === "live" &&
      kind.value.clientId === connection.client
    ) {
      const { clientId, number } = kind.value;

      const proposal = {
        ...{ sender: connection.peer.sender, oldestOpenEdit, edit: kind.value },
        seenCountsTo: countsTo(claim, kind.value.countsIn),
      };

      const name = nameOf(kind.value);
      const outcome = answerFromLog(traps, kind.value, log);
      const same = waitingByName.get(name);
      const isRefused = refusals.has(name) || refusalsInQuestion.has(name);
      const isStop = asksByHand(connection.peer, kind.value, "endRun");

      if (!hasWaited) {
        drags.passedBy(kind.value);
      }

      if (outcome !== undefined) {
        letGo(traps, kind.value);
      }

      if (outcome?.case === "saved") {
        send(connection, { case: "answer", value: { clientId, editNumber: number, outcome } });
      } else if (same !== undefined) {
        same.from = connection;
      } else if (isRefused || (outcome === undefined && connection.isHeld)) {
        return;
      } else if (outcome === undefined && traps.blocked.has(clientId)) {
        connection.hasDropped = true;
      } else if (outcome === undefined && connection.hasDropped) {
        drop(connection);
      } else if (!connection.isFull || hasWaited || isStop) {
        if (outcome === undefined && !hasWaited && !isStop) {
          const held = connection.debtor?.hold({
            ...{ number, bytes },
            isUrgent: asksByHand(connection.peer, kind.value, "undoRun"),
            goOn: () => {
              take(connection, message, bytes, true);
            },
          });

          connection.isFull = held === "full";

          if (held !== "goes on") {
            return;
          }
        }

        const size = outcome === undefined ? bytes : 0;
        const free = shares.take(clientId, size + backlog.eachBytes);

        if (free === undefined) {
          connection.isFull = true;
        } else if (outcome === undefined) {
          const isAlone = traps.alone.has(name) || traps.held.has(name);

          const next = {
            proposal,
            bytes: isAlone ? Infinity : bytes,
            from: connection,
            name,
            free,
            cost: (isStop ? undefined : connection.debtor?.charge(bytes)) ?? (() => {}),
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
        isHeld: false,
        line: undefined,
        debtor: undefined,
      };

      if (state === "stepped down") {
        drop(connection);
      } else {
        connections.add(connection);
      }

      const line = turns.open(
        () => connection.client,
        (bytes) => {
          const message = decodeClientMessage(bytes);

          if (message.ok) {
            take(connection, message.value, bytes.length);
          } else {
            drop(connection);
          }
        },
        (bytes) => {
          const message = decodeClientMessage(bytes);

          if (!message.ok || message.value.kind.case !== "edit") {
            drop(connection);
          }
        },
      );

      connection.line = line;
      connection.debtor = debts.open(
        peer.sender,
        () => connection.client,
        (editNumber) => {
          send(connection, { case: "later", value: { editNumber } });
        },
      );

      return {
        receive: (bytes) => {
          if (connection.state !== "offline") {
            line.arrive(bytes);
          }
        },
        leave: () => {
          drop(connection);
        },
      };
    },
  };
}
