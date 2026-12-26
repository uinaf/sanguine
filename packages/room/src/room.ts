import {
  ask,
  type Core,
  type CoreOutputKind,
  DropReason,
  Fault,
  type Proposal,
  type Released,
  requireSameVersion,
} from "@sanguine.build/core";
import type { Claim, EditId, Journal, Known, Owner } from "@sanguine.build/journal";
import {
  type Held as HeldObject,
  type HoldGranted,
  type Answer,
  type AnswerOutcome,
  type ClientMessage,
  decodeClientMessage,
  type Edit,
  type Hello,
  LaterReason,
  ReconnectReason,
  RunEnd,
  type RunRequestKind,
  type Sender,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

import {
  backlog,
  heldPeople,
  leastMessageBytes,
  maxConnections,
  openNumbers,
  silenceMs,
  type Windows,
} from "./budget.ts";
import { type Clock, later, withOwnSignals } from "./clock.ts";
import type { Claims, Kept } from "./claims.ts";
import { answerTo, type BatchState, stillOwns, store } from "./commit.ts";
import { relayDrags } from "./drags.ts";
import { newHolds } from "./holds.ts";
import { newPending } from "./pending.ts";
import { explainFormat } from "./format.ts";
import { newGaps } from "./gaps.ts";
import { inPieces, takeGroup, type Waiting } from "./groups.ts";
import { findWrongBatch } from "./match.ts";
import { forgetOldRuns } from "./restored.ts";
import type { Place } from "./place.ts";
import { Broken, encode, sharePieces } from "./sending.ts";
import { type Cost, type Debtor, newDebts } from "./debts.ts";
import { newShares } from "./shares.ts";
import { keepSnapshots, type SnapshotHost } from "./snapshots.ts";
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
import type { Passes, PeerPass, Reached } from "./gate.ts";
import { type Line, newTurns } from "./turns.ts";
import { openReader, type Reader, windowsOf } from "./window.ts";

export type { Clock } from "./clock.ts";

export type { CheckSnapshot, Finding, SnapshotHost } from "./snapshots.ts";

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
  /** How this server gets a canvas and keeps it, such as `keepWithTimer`. */
  readonly claims: Claims;
  readonly clients: Clients;
  readonly openCore: () => Promise<Core>;
  readonly newId: () => string;
  /** Eight random bytes that no page can guess, for `Mark`. */
  readonly newMark: () => Uint8Array;
  /** Without a number here, the room takes the one of `usualWindows`. */
  readonly windows?: Partial<Windows>;
  readonly clock: Clock;
  /**
   * Resolves after the host has read its other connections, such as `setImmediate` of Node. A
   * microtask is too early: then one connection holds up all others.
   */
  readonly nextTurn: () => Promise<void>;
  readonly report: (problem: Problem) => void;
  /** With it, somebody without a `sender` can join with a signed pass. */
  readonly passes?: Passes | undefined;
  /** Without it, the canvas gets no snapshots. */
  readonly snapshots?: SnapshotHost | undefined;
};

/** One connection, as the network gives it. `close` can be called more than once. */
export type Peer = {
  /**
   * Who is on this connection. The host knows it, and no message of the client can change it. An
   * agent says in each edit in which run it acts, and the core checks that.
   */
  readonly sender: Sender;
  /** Without it, the host answers for this person, and they may do everything. */
  readonly pass?: PeerPass;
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
  readonly reached: () => Reached;
  /** Ends the room. Nobody hears "refused", because the last batch may still be stored. */
  readonly stepDown: () => void;
  /**
   * A planned stop. It takes no new edit, waits 5 seconds at most for the last batch, ends every
   * connection and gives the canvas back. Without an answer to that batch, it gives nothing back.
   */
  readonly stop: () => Promise<void>;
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

type Arrived = {
  readonly proposal: Proposal;
  readonly bytes: number;
  readonly cost: Cost;
};

type Held = Arrived & { readonly free: () => void };

type Connection = {
  peer: Peer;
  state: "hello" | "joining" | "live" | "offline";
  client: string;
  hasDropped: boolean;
  isFull: boolean;
  isHeld: boolean;
  reader: Reader | undefined;
  held: Array<Held>;
  stopWaiting: () => void;
  line: Line | undefined;
  debtor: Debtor | undefined;
  isPassWanted: boolean;
  countsUntil: number;
};

type Submission = Waiting & {
  from: Connection;
  readonly name: string;
  readonly free: () => void;
  readonly cost: Cost;
  held: ReadonlyArray<HeldObject>;
};

type Refusal = { readonly to: Connection; readonly value: Answer; readonly free: () => void };

type Decision = {
  released: Released | undefined;
  isOwner: boolean;
  positions: ReadonlyArray<number>;
};

const nobody: Peer = { sender: { id: "" }, send: () => {}, close: () => {} };

const nothing: Decision = { released: undefined, isOwner: false, positions: [] };

const rightsOf =
  ({ rights }: PeerPass) =>
  (): ServerMessageKind => ({ case: "rights", value: rights() });

const nameForOperator = ({ clientId, number }: Pick<Edit, "clientId" | "number">): string =>
  `edit ${number} of client "${clientId}"`;

const asksByHand = (
  { sender }: Peer,
  { request, changes }: Edit,
  what: RunRequestKind["case"],
): boolean => sender.agent === undefined && request?.kind.case === what && changes.length === 0;

const stops = (peer: Peer, edit: Edit): boolean =>
  asksByHand(peer, edit, "endRun") &&
  edit.request?.kind.case === "endRun" &&
  edit.request.kind.value.reason === RunEnd.stopped;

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

type Shared = { readonly traps: Traps; readonly place: Place };

/** Compares the versions of our packages before it takes the canvas. Claims first and reads second (O1). */
export async function openRoom(
  canvas: string,
  host: Host,
  shared: Shared,
  stopped: AbortSignal,
): Promise<Room> {
  const core = await host.openCore();

  requireSameVersion(core);

  const { claim, kept } = await host.claims.open(canvas, stopped);

  try {
    return await openWith({ canvas, claim, kept, core, host, ...shared });
  } catch (error) {
    await kept.end("give back");
    throw error;
  }
}

type Opening = Omit<Start, "log">;

async function openWith({ canvas, claim, kept, core, host, traps, place }: Opening): Promise<Room> {
  const known = await readLog(host, canvas, claim);
  const log = known ?? [];

  for (const value of inPieces(0, log)) {
    const output = ask(core, { case: "load", value });

    if (output.case !== "done") {
      throw new Broken(`the core does not take the log of "${canvas}" after ${value.after}`);
    }
  }

  const room = runRoom({ canvas, claim, kept, core, log, host, traps, place });

  if (known === undefined) {
    room.stepDown();
  }

  return room;
}

type Start = {
  canvas: string;
  claim: Claim;
  kept: Kept;
  core: Core;
  log: Array<Uint8Array>;
  host: Host;
} & Shared;

function runRoom({ canvas, claim, kept, core, log, host, traps, place }: Start): Room {
  const { clients, newId } = host;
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
  const saving = new Set<Promise<unknown>>();

  const journal: Pick<Journal, "commit" | "renew"> = {
    renew: host.journal.renew,
    commit: async (batch) => {
      const extended = kept.extending();
      const answer = await host.journal.commit(batch);

      if (answer.tag === "stored") {
        extended();
      }

      return answer;
    },
  };

  const gaps = newGaps(host.nextTurn);

  const turns = newTurns(host.nextTurn, shares, (problem) => {
    report(problem);
    void stepDown();
  });

  const debts = newDebts(clock, shares, (cause) => {
    report(new Broken("the edits that wait cannot go on", { cause }));
    void stepDown();
  });

  const { promise: ended, resolve: end } = Promise.withResolvers<undefined>();

  let state: RoomState = "serving";
  let isDeciding = false;
  let deciding: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let borrowed = 0;
  const windows = windowsOf(host.windows);
  const pending = newPending();
  const holds = newHolds(clock.now, pending);

  function answered(edit: Edit, isSaved: boolean): void {
    pending.answered(edit);
    drags.answered(edit, isSaved);
  }

  const report = (error: Error) => {
    host.report({ canvas, error });
  };

  function blameSnapshot(cause: unknown): void {
    traps.hasLostSnapshots = true;
    report(
      new Broken(
        `a core stopped while it gave a snapshot, so the canvas "${canvas}" gets no more until the server starts again`,
        { cause },
      ),
    );
  }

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
      pending.leaves(connection.client);
      drags.leaves(connection.client);
      holds.leaves(connection);
    }

    connection.countsUntil = peer.pass?.endsAt() ?? Infinity;
    connection.state = "offline";
    connection.peer = nobody;
    connection.stopWaiting();
    connection.line?.close();
    connection.debtor?.close();
    connections.delete(connection);
    forgetRefusals(connection);

    for (const { free, cost } of connection.held.splice(0)) {
      free();
      cost(0);
    }

    connection.reader?.close();
    peer.pass?.leave();
    peer.close();
  }

  function send(connection: Connection, kind: ServerMessageKind): void {
    sendBytes(connection, encode(kind));
  }

  const isWelcome = ({ peer }: Connection): boolean =>
    peer.pass === undefined || peer.pass.may("read") === "yes";

  function endOfPass(connection: Connection): void {
    forgetWaiting(({ from }) => from === connection);
    drop(connection);
  }

  function endOldPasses(): void {
    [...connections].forEach(isWelcome);

    if (waiting.some(({ from }) => clock.now() >= from.countsUntil)) {
      forgetWaiting(({ from }) => clock.now() >= from.countsUntil);
    }
  }

  async function renew(connection: Connection, pass: PeerPass, signed: string): Promise<void> {
    if ((await pass.renew(signed)) && connection.state === "live") {
      if (pass.may("hold") !== "yes") {
        holds.leaves(connection);
      }

      if (pass.may("drag") !== "yes") {
        drags.leaves(connection.client);
      }

      connection.reader?.note("rights", rightsOf(pass));
    }
  }

  function askForPass(connection: Connection): void {
    connection.isPassWanted = connection.reader === undefined;
    connection.reader?.note("passWanted", () => ({ case: "passWanted", value: {} }));
  }

  const reached = (): Reached => ({ history: claim.history, position: log.length });

  async function signAgain(
    connection: Connection,
    pass: PeerPass,
    sign: NonNullable<PeerPass["sign"]>,
  ): Promise<void> {
    await renew(connection, pass, await sign(reached()));
  }

  function sendBytes(connection: Connection, message: Uint8Array): void {
    if (!isWelcome(connection)) {
      return;
    }

    try {
      connection.peer.send(message);
    } catch (error) {
      report(new Broken("a connection did not take a message", { cause: error }));
      drop(connection);
    }
  }

  function stepDown(how: Parameters<Kept["end"]>[0] = "reopen"): Promise<void> {
    if (state === "stepped down") {
      return Promise.resolve();
    }

    state = "stepped down";
    stopped.abort();
    waiting.length = 0;
    waitingByName.clear();
    refusals.clear();

    for (const connection of connections) {
      turnAway(connection, ReconnectReason.steppedDown);
    }

    const given = kept.end(how);

    end(undefined);

    return given;
  }

  async function stop(): Promise<void> {
    const work = Promise.all([deciding, ...saving]);
    const isDone = await answerTo(() => work.then(() => true), clock, stopped.signal);

    await stepDown(isDone === true ? "give back" : "leave");
  }

  function turnAway(connection: Connection, reason: ReconnectReason): void {
    send(connection, { case: "reconnect", value: { reason } });
    drop(connection);
  }

  const pieces = sharePieces(log, () =>
    connections.values().some(({ reader }) => reader?.isBehind() === true),
  );

  function tell(
    connection: Connection,
    answers: ReadonlyArray<Answer>,
    group: ReadonlyArray<Submission>,
    before: number,
  ): void {
    const { reader } = connection;
    const isMine = (index: number): boolean => group[index]?.from === connection;
    let decided = before;

    for (const [index, value] of answers.entries()) {
      if (value.outcome.case === "saved") {
        decided = Math.max(decided, value.outcome.value.position);
      } else if (isMine(index)) {
        reader?.answerAfter(decided, value, group[index]?.held);
      }
    }

    reader?.more();

    for (const [index, value] of answers.entries()) {
      if (isSaved(value) && isMine(index)) {
        reader?.answer(value);
      }
    }
  }

  function release(
    { answers, toSend }: Released,
    group: ReadonlyArray<Submission>,
    positions: ReadonlyArray<number>,
  ): void {
    const before = log.length;

    log.push(...(toSend?.entries ?? []));
    keeper?.grow(toSend?.entries ?? []);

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
      answered(proposal.edit, outcome?.case === "saved");
    }
  }

  function answerFound(
    { from, name, free, cost, proposal }: Submission,
    outcome: AnswerOutcome,
  ): void {
    const { clientId, number } = proposal.edit;
    const value = { clientId, editNumber: number, outcome };

    letGo(traps, proposal.edit);
    answered(proposal.edit, outcome.case === "saved");
    cost(0);

    if (outcome.case !== "saved") {
      refusals.get(name)?.free();
      refusals.set(name, { to: from, value, free });

      return;
    }

    free();

    if (from.state === "live") {
      from.reader?.answer(value);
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
    void stepDown();
  }

  function forgetWaiting(isIts: (submission: Submission) => boolean): void {
    const [gone, others] = [waiting.filter(isIts), waiting.filter((each) => !isIts(each))];

    for (const each of gone) {
      if (waitingByName.get(each.name) === each) {
        waitingByName.delete(each.name);
      }

      forget(each);
      each.cost(0);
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

    forget(submission);
    forgetWaiting(({ proposal }) => proposal.edit.clientId === edit.clientId);

    for (const connection of connections) {
      if (connection.client === edit.clientId) {
        connection.isHeld = true;
        takeHeld(connection);
      }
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
      const held = holds.opened(proposals);

      for (const each of group) {
        each.held = held.of(each.proposal.edit);
      }

      const output = ask(core, {
        case: "decide",
        value: { proposals, savedAt, heldIds: held.ids },
      });

      for (const edit of edits) {
        traps.alone.delete(nameOf(edit));
      }

      return output;
    } catch (error) {
      if (keeper?.isTaking() === true) {
        blameSnapshot(error);
      } else {
        blame(traps, edits);
      }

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
      void stepDown();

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
      void stepDown();
    }
  }

  async function sendSave({ log: artifact, expectedHead, entry, edit }: Sending) {
    if (artifact === "") {
      throw new Error("a save names no artifact, and the log without a name is the canvas");
    }

    if (stopping !== undefined) {
      return "stepped down";
    }

    const sent = store(
      journal,
      { ...owner, log: artifact, expectedHead, batchId: newId(), entries: [entry], edits: [edit] },
      clock,
      stopped.signal,
      () => {},
    );

    saving.add(sent);

    const { tag } = await sent.finally(() => saving.delete(sent));

    if (tag === "stepped down") {
      void stepDown();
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

    while (waiting.length > 0 && !isConfirmed && stopping === undefined) {
      endOldPasses();

      if (waiting.length === 0) {
        break;
      }

      const group = takeGroup(waiting);

      for (const each of group) {
        if (waitingByName.get(each.name) === each) {
          waitingByName.delete(each.name);
        }
      }

      const { released, isOwner, positions } = await decide(group);

      holds.closed();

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
      to.reader?.answerAfter(log.length, value);
      to.reader?.more();
    }
  }

  function answerAll(): void {
    if (!isDeciding) {
      isDeciding = true;
      deciding = decideAll();
    }
  }

  async function decideAll(): Promise<void> {
    gaps.begin();

    try {
      while (stopping === undefined && (waiting.length > 0 || refusals.size > 0)) {
        await answerNext();
        gaps.pass();
      }
    } catch (error) {
      report(new Broken(`the room "${canvas}" stopped`, { cause: error }));
      void stepDown();
    } finally {
      isDeciding = false;
      gaps.end();
    }
  }

  const drags = relayDrags(
    clock,
    stopped.signal,
    report,
    () => {
      endOldPasses();

      return [...connections].flatMap(({ state: isAt, client, reader }) =>
        isAt === "live" && reader !== undefined ? [{ client, send: reader.openRound() }] : [],
      );
    },
    pending,
  );

  function borrow(): (() => void) | undefined {
    if (borrowed >= windows.openingPlaces) {
      return undefined;
    }

    borrowed += 1;

    return () => {
      borrowed -= 1;
    };
  }

  async function admit(connection: Connection, hello: Hello): Promise<void> {
    const { sender, pass } = connection.peer;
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

    const live = connections.values().filter((each) => each.state === "live");

    if (Array.from(live).length >= maxConnections) {
      turnAway(connection, ReconnectReason.full);

      return;
    }

    connection.client = client;
    connection.state = "live";
    connection.reader = openReader(after, {
      ...{ pieces, clock, newMark: host.newMark, windows, borrow },
      write: (message) => {
        sendBytes(connection, message);
      },
      isSilent: () => {
        turnAway(connection, ReconnectReason.tooSlow);
      },
    });
    connection.reader.begin(
      {
        case: "welcome",
        value: {
          ...{ you: sender, clientId: client },
          ...{ historyId: claim.history, position: log.length },
        },
      },
      pass === undefined ? undefined : rightsOf(pass),
    );

    if (connection.isPassWanted) {
      askForPass(connection);
    }
  }

  function payAndTake(connection: Connection, { proposal, bytes }: Arrived): void {
    const { edit } = proposal;
    const isStop = stops(connection.peer, edit);

    if (isStop || !isNew(connection, edit)) {
      queue(connection, { proposal, bytes, cost: () => {} }, isStop);
    } else if (!connection.isFull) {
      pending.arrives(edit);

      const goOn = () => {
        const cost = connection.debtor?.charge(bytes) ?? (() => {});

        queue(connection, { proposal, bytes, cost }, true);
      };

      const paying = connection.debtor?.hold({
        ...{ number: edit.number, bytes, goOn },
        isUrgent: asksByHand(connection.peer, edit, "undoRun"),
      });

      if (paying === "full") {
        connection.isFull = true;
        pending.skipped(edit);
      }

      if (paying === "goes on") {
        goOn();
      }
    }
  }

  function isNew(connection: Connection, edit: Edit): boolean {
    const name = nameOf(edit);

    return (
      answerFromLog(traps, edit, log) === undefined &&
      !waitingByName.has(name) &&
      !refusals.has(name) &&
      !refusalsInQuestion.has(name) &&
      !connection.isHeld &&
      !connection.hasDropped &&
      !traps.blocked.has(edit.clientId)
    );
  }

  function queue(connection: Connection, arrived: Arrived, mayPass: boolean): void {
    const isNext = stops(connection.peer, arrived.proposal.edit)
      ? connection.reader?.takesStop()
      : connection.held.length === 0 && connection.reader?.takesEdit();

    if (isNext === true) {
      takeEdit(connection, arrived, mayPass);

      return;
    }

    const free =
      connection.isFull && !mayPass
        ? undefined
        : shares.take(connection.client, arrived.bytes + backlog.eachBytes);

    if (free === undefined) {
      connection.isFull = true;
      arrived.cost(0);
      pending.skipped(arrived.proposal.edit);
    } else {
      connection.held.push({ ...arrived, free });
    }
  }

  function takeEdit(
    connection: Connection,
    arrived: Arrived,
    mayPass: boolean,
    paid?: () => void,
  ): void {
    const { edit } = arrived.proposal;
    const { clientId, number } = edit;
    const name = nameOf(edit);
    const outcome = answerFromLog(traps, edit, log);
    const same = waitingByName.get(name);
    const isRefused = refusals.has(name) || refusalsInQuestion.has(name);

    const letPass = () => {
      paid?.();
      arrived.cost(0);
    };

    if (outcome !== undefined) {
      letGo(traps, edit);
    }

    if (outcome?.case === "saved") {
      letPass();
      connection.reader?.expectAnswer();
      connection.reader?.answer({ clientId, editNumber: number, outcome });
      answered(edit, true);
    } else if (same !== undefined) {
      letPass();

      if (same.from !== connection) {
        same.from = connection;
        connection.reader?.expectAnswer();
      }
    } else if (isRefused || (outcome === undefined && connection.isHeld)) {
      letPass();
      pending.skipped(edit);
    } else if (outcome === undefined && traps.blocked.has(clientId)) {
      letPass();
      pending.skipped(edit);
      connection.hasDropped = true;
    } else if (outcome === undefined && connection.hasDropped) {
      letPass();
      drop(connection);
    } else {
      wait(connection, arrived, outcome, mayPass, paid);
    }

    answerAll();
  }

  function wait(
    connection: Connection,
    { proposal, bytes, cost }: Arrived,
    outcome: AnswerOutcome | undefined,
    mayPass: boolean,
    paid: (() => void) | undefined,
  ): void {
    const { edit } = proposal;
    const { clientId, number } = edit;
    const name = nameOf(edit);
    const size = outcome === undefined ? bytes : 0;

    const free =
      paid ??
      (connection.isFull && !mayPass ? undefined : shares.take(clientId, size + backlog.eachBytes));

    if (free === undefined) {
      connection.isFull = true;
      cost(0);
      pending.skipped(edit);

      return;
    }

    connection.reader?.expectAnswer();

    if (outcome !== undefined) {
      answered(edit, false);
      cost(0);
      refusals.set(name, {
        ...{ to: connection, free },
        value: { clientId, editNumber: number, outcome },
      });

      return;
    }

    const isAlone = traps.alone.has(name) || traps.held.has(name);

    const next = {
      ...{ proposal, bytes: isAlone ? Infinity : bytes },
      ...{ from: connection, name, free, cost, held: [] },
    };

    waiting.push(next);
    waitingByName.set(name, next);
    pending.willAnswer(edit);
  }

  function takeHeld(connection: Connection): void {
    const nextStop = (): number =>
      connection.reader?.takesStop() === true
        ? connection.held.findIndex(({ proposal }) => stops(connection.peer, proposal.edit))
        : -1;

    for (;;) {
      const at = nextStop();
      const isFree = at >= 0 || connection.reader?.takesEdit() === true;
      const [next] = isFree ? connection.held.splice(Math.max(at, 0), 1) : [];

      if (next === undefined) {
        return;
      }

      takeEdit(connection, next, true, next.free);
    }
  }

  function forget({ from, free, proposal }: Submission): void {
    free();
    answered(proposal.edit, false);
    from.reader?.expectNoAnswer();
  }

  function take(connection: Connection, message: ClientMessage, bytes: number): void {
    const { kind, oldestOpenEdit } = message;
    const { pass } = connection.peer;

    if (!isWelcome(connection)) {
      return;
    }

    if (kind.case === "hello" && connection.state === "hello" && kind.value.protocol === protocol) {
      connection.state = "joining";
      connection.stopWaiting();
      admit(connection, kind.value).catch((error: unknown) => {
        report(new Broken("a client could not join", { cause: error }));
        drop(connection);
      });
    } else if (kind.case === "hello" && connection.state === "hello") {
      const isOlder = kind.value.protocol < protocol;
      const reason = isOlder ? ReconnectReason.pageTooOld : ReconnectReason.serverTooOld;

      send(connection, { case: "reconnect", value: { reason } });
      drop(connection);
    } else if (kind.case === "newPass" && connection.state === "live" && pass !== undefined) {
      renew(connection, pass, kind.value.pass).catch((cause: unknown) => {
        report(new Broken("a new pass could not be read", { cause }));
        turnAway(connection, ReconnectReason.passNeeded);
      });
    } else if (
      pass !== undefined &&
      ((kind.case === "drag" && pass.may("drag") !== "yes") ||
        (kind.case === "hold" && !kind.value.over && pass.may("hold") !== "yes"))
    ) {
      return;
    } else if (kind.case === "drag" && connection.state === "live") {
      const [sender, clientId] = [connection.peer.sender, connection.client];

      drags.take({ sender, clientId, drag: kind.value }, bytes);
    } else if (kind.case === "hold" && connection.state === "live") {
      const { client, reader } = connection;
      const tell = (granted: HoldGranted) => reader?.granted(granted);

      holds.ask(connection, { client, sender: connection.peer.sender, tell }, kind.value);
    } else if (kind.case === "ping" && connection.state === "live") {
      connection.reader?.pong();
    } else if (kind.case === "mark" && connection.reader?.confirm(kind.value.bytes) === true) {
      takeHeld(connection);
    } else if (
      kind.case === "edit" &&
      connection.state === "live" &&
      kind.value.clientId === connection.client &&
      kind.value.number - oldestOpenEdit < openNumbers
    ) {
      const proposal = { sender: connection.peer.sender, oldestOpenEdit, edit: kind.value };

      drags.passedBy(kind.value);

      payAndTake(connection, { proposal, bytes, cost: () => {} });
    } else if (kind.case !== "drag" && kind.case !== "hold") {
      drop(connection);
    }
  }

  kept.lost.addEventListener("abort", () => void stepDown(), { once: true });

  if (kept.lost.aborted) {
    void stepDown();
  }

  const keeper =
    host.snapshots === undefined || traps.hasLostSnapshots
      ? undefined
      : keepSnapshots({
          ...{
            host: host.snapshots,
            owner,
            core,
            log,
            gaps,
            place,
            clock,
            newId,
            report,
            stepDown: () => {
              void stepDown();
            },
          },
          stopped: stopped.signal,
          trapped: (cause) => {
            blameSnapshot(cause);
            void stepDown();
          },
        });

  return {
    state: () => state,
    ...{ ended, reached },
    stepDown: () => {
      void stepDown();
    },
    stop: () => (stopping ??= stop()),
    door: {
      ...{ owner, ended: stopped.signal, renew: confirmClaim, send: sendSave },
      isOpen: () => stopping === undefined && !stopped.signal.aborted,
    },
    join: (peer) => {
      const connection: Connection = {
        ...{ peer, state: "hello", client: "", reader: undefined, line: undefined, held: [] },
        ...{ hasDropped: false, isFull: false, isHeld: false, debtor: undefined },
        ...{ isPassWanted: false, countsUntil: Infinity },
        stopWaiting: () => {},
      };

      const early = connections.values().filter((each) => each.state !== "live");

      if (state === "stepped down" || stopping !== undefined) {
        drop(connection);
      } else if (Array.from(early).length >= maxConnections) {
        turnAway(connection, ReconnectReason.full);
      } else {
        connection.stopWaiting = later(clock, silenceMs, () => {
          drop(connection);
        });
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
        (bytes, isFirst) => {
          if (!isFirst && bytes.length > leastMessageBytes) {
            return;
          }

          const message = decodeClientMessage(bytes);

          if (message.ok && message.value.kind.case === "mark") {
            take(connection, message.value, bytes.length);
          } else if (isFirst && (!message.ok || message.value.kind.case !== "edit")) {
            drop(connection);
          }
        },
      );

      connection.line = line;

      peer.pass?.enter(
        { history: claim.history, position: () => log.length },
        {
          wanted: () => {
            const { pass } = connection.peer;

            if (pass?.sign === undefined) {
              queueMicrotask(() => {
                askForPass(connection);
              });
            } else {
              signAgain(connection, pass, pass.sign).catch((cause: unknown) => {
                report(new Broken("the host signed no new pass, so this one ends", { cause }));
              });
            }
          },
          ended: () => {
            endOfPass(connection);
          },
        },
      );

      connection.debtor = debts.open(
        peer.sender,
        () => connection.client,
        (editNumber) => {
          connection.reader?.later(editNumber, LaterReason.tooFast);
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
