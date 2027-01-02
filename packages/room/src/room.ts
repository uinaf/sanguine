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
import { type Grant, GrantSource } from "@sanguine.build/core/inside";
import type { Claim, EditId, Journal, Known, Owner } from "@sanguine.build/journal";
import {
  type Held as HeldObject,
  type Hold,
  type HoldGranted,
  type Answer,
  type AnswerOutcome,
  type ClientMessage,
  decodeClientMessage,
  decodeEntry,
  type Edit,
  encodeEditContent,
  type FoundOutcome,
  type Hello,
  type Question,
  LaterReason,
  ReconnectReason,
  RefusalReason,
  type Rights,
  RunEnd,
  type RunRequestKind,
  type Sender,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { pageBytes, protocol } from "@sanguine.build/proto/protocol";

import {
  accessLookup,
  claims,
  looks,
  dragBytes,
  eachBytes,
  heldPeople,
  leastMessageBytes,
  limits,
  openEdits,
  type LongestLog,
  openNumbers,
  quiet as quietTimes,
  rate,
  silenceMs,
  type Memory,
  type Windows,
  joinAnswerMs,
} from "./budget.ts";
import {
  accessReader,
  type EndAccess,
  type EndResult,
  noteEnd,
  RequestConflict,
  requestIndex,
  sameEnd,
} from "./ends.ts";
import { format } from "./format.ts";
import { type Clock, deadline, later, withOwnSignals } from "./clock.ts";
import type { Claims, Kept } from "./claims.ts";
import { answerTo, type BatchState, pauseAfter, stillOwns, store } from "./commit.ts";
import { relayDrags } from "./drags.ts";
import { newLog, type Log } from "./log.ts";
import { newOlder } from "./older.ts";
import { type Opened, openCanvas } from "./opening.ts";
import { withoutHidden } from "./hidden.ts";
import { mayMeetHold, newHolds } from "./holds.ts";
import { newPending } from "./pending.ts";
import { type Inquiry, openQuestions, type Settled } from "./questions.ts";
import { newGaps } from "./gaps.ts";
import { takeGroup, type Waiting } from "./groups.ts";
import { type Asked, type Look, openLook } from "./look.ts";
import { findWrongBatch } from "./match.ts";
import { forgetOldRuns } from "./restored.ts";
import type { Place } from "./place.ts";
import { Broken, encode, sharePieces } from "./sending.ts";
import { type Cost, type Debtor, newDebts } from "./debts.ts";
import type { Setbacks } from "./setbacks.ts";
import { memoryOf, newShares } from "./shares.ts";
import { longestOf, newLength } from "./length.ts";
import { newWaiters } from "./read-only.ts";
import { keepSnapshots, type SnapshotHost } from "./snapshots.ts";
import { newTimes } from "./times.ts";
import { answerFromLog, blame, findInLog, hold, letGo, nameOf, type Traps } from "./traps.ts";
import type { Passes, PeerPass, Reached } from "./gate.ts";
import { type Line, newTurns } from "./turns.ts";
import { whenUnused } from "./unused.ts";
import { openReader, type Reader, windowsOf } from "./window.ts";

export type { Clock } from "./clock.ts";

export type { CheckSnapshot, Finding, Growth, Packer, SnapshotHost } from "./snapshots.ts";

export type RoomState = "serving" | BatchState | "stepped down";

/**
 * Which client ids the server gave out, and to whom. An id is stored before anyone hears it. An
 * agent keeps its id over its runs, and for anybody else the id is unknown.
 *
 * Every call has to end, also when the database is away. After 5 seconds the room sends the page away,
 * and it comes again, but nobody takes back what an open call holds, such as a place in a pool.
 */
export interface Clients {
  readonly remember: (canvas: string, client: string, sender: Sender) => Promise<void>;
  readonly knows: (canvas: string, client: string, sender: Sender) => Promise<boolean>;
}

/** What went wrong and goes to the operator. The error alone does not say where. */
export type Problem = { canvas: string; error: Error };

type HoldObserver = {
  readonly began: (client: string) => () => void;
  readonly granted: (connection: object, client: string, request: Hold, until: number) => void;
  readonly released: (connection: object, grab?: number) => void;
  readonly opening: (group: ReadonlyArray<Proposal>) => void;
  readonly settledRefusal?: (edit: Proposal["edit"]) => void;
  readonly tookOnly: (group: ReadonlyArray<Proposal>) => void;
  readonly closed: () => void;
};

export type Host = {
  readonly journal: Journal;
  /** How this server gets a canvas and keeps it, such as `keepWithTimer`. */
  readonly claims: Claims;
  readonly clients: Clients;
  readonly openCore: () => Promise<Core>;
  readonly newId: () => string;
  /** Eight random bytes that no page can guess, for `Mark`. */
  readonly newMark: () => Uint8Array;
  /** SHA-256. The room computes the digest of each edit itself, and believes no page (E2). */
  readonly digest: (content: Uint8Array) => Uint8Array;
  /** Without a number here, the room takes the one of `usualWindows`. */
  readonly windows?: Partial<Windows>;
  /** The same with `usualMemory`. */
  readonly memory?: Partial<Memory>;
  /** The same with `usualLongest`. */
  readonly longestLog?: Partial<LongestLog>;
  readonly clock: Clock;
  /**
   * Resolves after the host has read its other connections, such as `setImmediate` of Node. A
   * microtask is too early: then one connection holds up all others.
   */
  readonly nextTurn: () => Promise<void>;
  readonly report: (problem: Problem) => void;
  /** Good news for the operator, such as the end of a problem. */
  readonly note?: (line: string) => void;
  /** With it, somebody without a `sender` can join with a signed pass. */
  readonly passes?: Passes | undefined;
  /**
   * The ids of the objects whose values no reader gets, also not from older entries. The journal keeps
   * them. The room asks when it opens, so use `reopen` after a change. An object that people already see
   * stays on their screens until an edit deletes it.
   */
  readonly hidden?: ((canvas: string) => ReadonlySet<string>) | undefined;
  /** Agents can propose changes but cannot write directly, even with edit permission. */
  readonly requireAgentApproval?: boolean;
  /**
   * `false` on a host that forgets its holds at a start and does not wait after it (H5). Then nobody
   * gets a hold, and an agent can change what a person drags.
   */
  readonly grantsHolds: boolean;
  readonly observeHolds?: (core: Core, canvas: string) => HoldObserver;
  /** Without it, the canvas gets no snapshots. */
  readonly snapshots?: SnapshotHost | undefined;
  /** `true` on a host that takes an unused canvas out of the memory itself. Then no room does. */
  readonly keepsUnused?: boolean;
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
  /** The position of the last entry that ended the passes of a person, or 0. */
  readonly endedAt: (personId: string) => number;
  readonly readOnly: boolean;
  readonly recognizes: (request: EndAccess) => Promise<boolean>;
  readonly waitForRemoval: (answer: EndResult) => Promise<EndResult>;
  readonly endAccess: (request: EndAccess, shut: (checking: boolean) => void) => Promise<EndResult>;
  /** Somebody used the room without a connection, so its time without use starts again. */
  readonly isUsed: () => void;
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
  readonly reached: Room["reached"];
  readonly endedAt: Room["endedAt"];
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
  canDragGroups: boolean;
  page: string;
  readonly away: Set<Submission>;
  readonly unanswered: Map<number, Question & { readonly asked: boolean }>;
  hasDropped: boolean;
  isFull: boolean;
  isHeld: boolean;
  newest: number;
  reader: Reader | undefined;
  held: Array<Held>;
  questions: Array<Question>;
  stopWaiting: () => void;
  line: Line | undefined;
  debtor: Debtor | undefined;
  isPassWanted: boolean;
  countsUntil: number;
  lastGrant?: Grant | undefined;
};

type Submission = Waiting &
  Asked & {
    from: Connection;
    readonly name: string;
    readonly free: () => void;
    readonly cost: Cost;
    held?: () => ReadonlyArray<HeldObject>;
    isAway: boolean;
  };

type Refusal = { readonly to: Connection; readonly value: Answer; readonly free: () => void };

type Decision = {
  released: Released | undefined;
  isOwner: boolean;
  positions: ReadonlyArray<number>;
};

const nobody: Peer = { sender: { id: "" }, send: () => {}, close: () => {} };

const nothing: Decision = { released: undefined, isOwner: false, positions: [] };

function hasOwnDigest(edit: Edit, digest: Host["digest"]): boolean {
  const content = encodeEditContent(edit);

  return content.ok && digest(content.bytes).join() === edit.digest.join();
}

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
  log: Log,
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

  const areInLog = pairs.every(
    ({ edit, answer }) =>
      answer?.outcome.case !== "saved" || log.has(answer.outcome.value.position, edit),
  );

  return areInLog ? undefined : "the core says that it is saved, and the log does not have it";
}

const isSaved = ({ outcome }: Answer): boolean => outcome.case === "saved";

const needsNoClaim = (answer: Answer): boolean =>
  isSaved(answer) || answer.outcome.case === "forgotten";

function releasedFrom(output: CoreOutputKind): Released {
  if (output.case !== "released") {
    throw new Broken(`the core gave ${output.case} and no answers`);
  }

  return output.value;
}

type Shared = {
  readonly traps: Traps;
  readonly place: Place;
  readonly isAwaited: () => boolean;
  readonly unused: () => void;
  readonly restored: Setbacks;
};

function affected(sender: Sender, request: EndAccess): boolean {
  return (sender.agent?.personId ?? sender.id) === request.personId;
}

function isDragPlace(bytes: Uint8Array): boolean {
  if (bytes.length > dragBytes) {
    return false;
  }

  const message = decodeClientMessage(bytes);

  return (
    message.ok && message.value.kind.case === "drag" && message.value.kind.value.fields.length > 0
  );
}

/** Compares the versions of our packages before it takes the canvas. Claims first and reads second (O1). */
export async function openRoom(
  canvas: string,
  host: Host,
  shared: Shared,
  stopped: AbortSignal,
  forStop = false,
): Promise<Room> {
  const core = await host.openCore();

  requireSameVersion(core);

  const { claim, kept } = await host.claims.open(canvas, stopped, forStop);

  try {
    return await openWith({ canvas, claim, kept, core, host, ...shared });
  } catch (error) {
    await kept.end("give back");
    throw error;
  }
}

type Opening = Omit<Start, "opened" | "restored"> & Pick<Shared, "restored">;

async function openWith(opening: Opening & { core: Core }): Promise<Room> {
  const { canvas, claim, core, host } = opening;
  let isRestored = false;

  const restored = () => {
    if (!isRestored) {
      isRestored = true;
      opening.restored(canvas, claim.history);
    }
  };

  const opened = await openCanvas({
    restored,
    ...{ canvas, core, openCore: host.openCore, clock: host.clock },
    claim: { history: claim.history, fence: claim.fence },
    claimedHead: claim.head,
    ...{ journal: host.journal, snapshots: host.snapshots },
    keptLogBytes: memoryOf(host.memory).keptLogBytes,
    report: (error) => {
      host.report({ canvas, error });
    },
  });

  const room = runRoom({
    ...{ ...opening, restored },
    opened: opened ?? {
      core,
      log: newLog(),
      newest: undefined,
      damaged: new Set(),
      unreadUpTo: undefined,
      ends: new Map(),
      requests: new Map(),
    },
  });

  if (opened === undefined) {
    room.stepDown();
  }

  return room;
}

type Start = {
  canvas: string;
  claim: Claim;
  kept: Kept;
  opened: Opened;
  host: Host;
  restored: () => void;
} & Omit<Shared, "restored">;

function runRoom(start: Start): Room {
  const { canvas, claim, kept, opened, host, traps, place, restored } = start;

  const needsApproval = (peer: Peer): boolean =>
    host.requireAgentApproval === true && peer.sender.agent !== undefined;

  function effective(peer: Peer, rights?: Rights): Rights | undefined {
    if (!needsApproval(peer)) {
      return rights;
    }

    return {
      canView: true,
      canComment: false,
      canApprove: false,
      canExport: false,
      canAdmin: false,
      ...rights,
      canEdit: false,
      canSuggest: rights === undefined || rights.canSuggest || rights.canEdit,
    };
  }

  function authority(peer: Peer): { grant: Grant; until: number } | undefined {
    if (!peer.pass) {
      return {
        grant: { source: GrantSource.trusted, passPosition: 0, can: effective(peer) },
        until: Infinity,
      };
    }

    const current = peer.pass.current();

    if (!current) {
      return undefined;
    }

    return {
      grant: {
        source: GrantSource.signed,
        passPosition: current.position,
        can: effective(peer, current.rights),
      },
      until: current.endsAt,
    };
  }

  const rightsOf = (peer: Peer) => (): ServerMessageKind => {
    const value = authority(peer)?.grant.can;

    if (value === undefined) {
      throw new Broken("a peer without a pass was asked for its rights");
    }

    return { case: "rights", value };
  };

  const { core, log } = opened;
  const { clients, newId } = host;
  const owner = { canvas, history: claim.history, fence: claim.fence };
  const clock = withOwnSignals(host.clock);
  const nextTime = newTimes(clock.now, opened.newest);
  const connections = new Set<Connection>();
  const waiters = newWaiters<Connection>(clock);
  const waiting: Array<Submission> = [];
  const waitingByName = new Map<string, Submission>();
  const refusals = new Map<string, Refusal>();
  const refusalsInQuestion = new Map<string, Refusal>();
  const memory = memoryOf(host.memory);

  const shares = newShares(memory, (client) => {
    drags.makeRoom(client);
  });

  const inThisHistory = forgetOldRuns(claim);
  const stopped = new AbortController();
  const saving = new Set<Promise<unknown>>();
  const began = kept.steady();

  const ending = new Set<{
    request: EndAccess;
    startWait: () => void;
    finish: (answer: EndResult) => void;
  }>();

  let generation = 0;

  const accessLog = accessReader(host.journal, owner, clock, stopped.signal, (reason) => {
    if (reason === "restored") {
      restored();
    }

    void stepDown();
  });

  const requests = requestIndex(
    opened.requests,
    opened.ends.size === 0 ? 0 : Math.max(0, log.openedAt - 1),
    accessLog,
    () => host.nextTurn(),
    stopped.signal,
  );

  const looking = new Map<string, { request: EndAccess; result: Promise<EndResult> }>();

  const closing = (sender: Sender, signed: boolean): boolean =>
    ending
      .values()
      .some(({ request }) => (signed || request.endsRuns) && affected(sender, request));

  const blocked = ({ proposal, from }: Submission): boolean =>
    closing(
      proposal.sender,
      from.peer.pass !== undefined || from.lastGrant?.source === GrantSource.signed,
    );

  const closingPeer = ({ sender, pass }: Peer): boolean => closing(sender, pass !== undefined);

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
  let mostEdits = limits.proposals;
  let needsTurn = false;
  let hasNews = false;
  let deciding: Promise<void> | undefined;
  let stopping: Promise<void> | undefined;
  let borrowed = 0;
  let quiet: AbortController | undefined;
  let full: AbortController | undefined;
  let tooLong: AbortController | undefined;
  let isConfirming = false;
  let isWaitingForHolds = false;
  const unsure: Array<() => void> = [];
  const windows = windowsOf(host.windows);
  const observer = host.observeHolds?.(core, canvas);
  const pending = newPending(observer?.began);
  const holds = newHolds(kept, pending);

  const longest = longestOf(host.longestLog);

  const length = newLength(longest, log, (now, entries) => {
    if (now === "over") {
      host.note?.(`"${canvas}" has a new checked snapshot. Saving goes on.`);

      return;
    }

    if (now === "damaged") {
      report(
        new Broken(
          `"${canvas}" lost its opening snapshot to damage. New edits wait for a checked snapshot because the server cannot count the older bytes (P8)`,
        ),
      );

      return;
    }

    const start = `"${canvas}" has ${entries} changes since its newest checked snapshot`;

    const next =
      keeper === undefined
        ? "This server takes no snapshots of it, so one that does has to open it"
        : "The server takes the next one by itself";

    report(
      new Broken(
        now === "half"
          ? `${start}. At ${longest.entries} changes or ${longest.bytes} bytes, new ones wait for another snapshot. ${next}`
          : `${start}, so new ones wait for another snapshot. What was saved is safe. ${next}`,
      ),
    );
  });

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

  const look: Look = openLook({
    ...{ journal: host.journal, canvas, claim, clock, stopped: stopped.signal, restored },
    stepDown: () => {
      void stepDown();
    },
    nextTurn: host.nextTurn,
    head: () => Math.max(log.head(), opened.unreadUpTo ?? 0),
    goOn: () => {
      questions.goOn();
      answerAll();
    },
    beforeRetry: mayShow,
  });

  const questions = openQuestions<Connection>(look, (inquiry, verdict) => {
    if (verdict.tag === "not there" || !verdict.needsClaim) {
      answerQuestion(inquiry, verdict);

      return;
    }

    unsure.push(() => {
      answerQuestion(inquiry, verdict);
    });

    if (unsure.length === 1 && !isConfirming) {
      void answerUnsure();
    }
  });

  async function answerUnsure(): Promise<void> {
    isConfirming = true;

    while (unsure.length > 0 && !stopped.signal.aborted) {
      await host.nextTurn();

      const answers = unsure.splice(0);

      await confirmClaim();

      for (const answer of answers) {
        answer();
      }
    }

    isConfirming = false;
  }

  async function decideAfterWait(): Promise<void> {
    isWaitingForHolds = true;
    await clock.sleep(kept.agentsWaitMs(), stopped.signal);
    isWaitingForHolds = false;

    if (!stopped.signal.aborted) {
      answerAll();
    }
  }

  function isReady(submission: Submission): boolean {
    if (submission.isAway || blocked(submission)) {
      return false;
    }

    if (mayMeetHold(submission.proposal) && kept.agentsWaitMs() > 0) {
      if (!isWaitingForHolds) {
        void decideAfterWait();
      }

      return false;
    }

    const verdict = look.judge(submission);

    if (verdict.tag !== "ask") {
      return verdict.tag === "there" || mayGrow(submission);
    }

    look.ask(submission);

    return false;
  }

  function mayGrow({ from, proposal: { edit } }: Submission): boolean {
    const mayPass =
      !length.isFull() ||
      stops(from.peer, edit) ||
      asksByHand(from.peer, edit, "undoRun") ||
      opened.unreadUpTo !== undefined ||
      answerFromLog(traps, edit, log) !== undefined;

    if (!mayPass && tooLong === undefined) {
      tooLong = new AbortController();
      void waitForSnapshot(AbortSignal.any([tooLong.signal, stopped.signal]));
    }

    return mayPass;
  }

  async function waitForSnapshot(over: AbortSignal): Promise<void> {
    length.tell();

    while (!over.aborted && waiting.some(({ isAway }) => !isAway)) {
      const newest = new Map<Connection, number>();

      for (const { from, isAway, proposal } of waiting) {
        if (!isAway) {
          newest.set(from, Math.max(newest.get(from) ?? 0, proposal.edit.number));
        }
      }

      for (const [{ reader }, number] of newest) {
        reader?.later(number, LaterReason.needsSnapshot);
      }

      keeper?.goOn();
      await clock.sleep(Math.min(rate.tellMs, keeper?.pauseLeft() || rate.tellMs), over);
    }

    if (!over.aborted) {
      tooLong = undefined;
    }
  }

  function hearChecked(position: number): void {
    length.checked(position);

    if (!length.isFull() && tooLong !== undefined) {
      tooLong.abort();
      tooLong = undefined;
      answerAll();
    }
  }

  function noteUse(): void {
    if (connections.size > 0) {
      unused?.isOver();
    } else {
      unused?.begins();
    }
  }

  function drop(connection: Connection): void {
    if (connection.state === "offline") {
      return;
    }

    const { peer } = connection;

    if (connection.state === "live") {
      pending.leaves(connection.client);
      drags.leaves(connection.client);
      observer?.released(connection);
      holds.leaves(connection);
    }

    const last = authority(peer);
    connection.countsUntil = last?.until ?? 0;
    connection.lastGrant = last?.grant;
    connection.state = "offline";
    connection.peer = nobody;
    connection.stopWaiting();
    connection.line?.close();
    connection.debtor?.close();
    connections.delete(connection);
    noteUse();
    waiters.leave(connection);
    forgetRefusals(connection);

    for (const { free, cost } of connection.held.splice(0)) {
      free();
      cost(0);
    }

    connection.questions.length = 0;
    forgetAway(connection, Infinity);
    questions.leaves(connection);
    connection.reader?.close();
    peer.pass?.leave();
    peer.close();
  }

  function send(connection: Connection, kind: ServerMessageKind): void {
    sendBytes(connection, encode(kind));
  }

  const isWelcome = ({ peer }: Connection, now = clock.now()): boolean =>
    !closingPeer(peer) && (peer.pass === undefined || peer.pass.isGood(now));

  function forgetAndGoOn(isIts: (submission: Submission) => boolean): void {
    if (waiting.some(isIts)) {
      forgetWaiting(isIts);
      answerAll();
    }
  }

  function endOfPass(connection: Connection): void {
    forgetAndGoOn(({ from }) => from === connection);
    drop(connection);
  }

  function endOldPasses(): void {
    const now = clock.now();

    for (const connection of connections) {
      isWelcome(connection, now);
    }

    forgetAndGoOn(({ from }) => now >= from.countsUntil);
  }

  async function renew(connection: Connection, pass: PeerPass, signed: string): Promise<void> {
    if ((await pass.renew(signed)) && connection.state === "live") {
      if (pass.may("hold") !== "yes") {
        observer?.released(connection);
        holds.leaves(connection);
      }

      if (pass.may("drag") !== "yes") {
        drags.leaves(connection.client);
      }

      connection.reader?.note("rights", rightsOf(connection.peer));
    }
  }

  function askForPass(connection: Connection): void {
    connection.isPassWanted = connection.reader === undefined;
    connection.reader?.note("passWanted", () => ({ case: "passWanted", value: {} }));
  }

  const storedUpTo = (): number => Math.max(log.head(), opened.unreadUpTo ?? 0);

  const endedAt = (personId: string): number => opened.ends.get(personId) ?? 0;

  const reached = (): Reached => ({ history: claim.history, position: storedUpTo() });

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

  const whenLost = (): void => {
    void stepDown();
  };

  function stepDown(how: Parameters<Kept["end"]>[0] = "reopen"): Promise<void> {
    if (state === "stepped down") {
      return Promise.resolve();
    }

    kept.lost.removeEventListener("abort", whenLost);
    state = "stepped down";
    stopped.abort();

    for (const call of ending) {
      call.finish({ tag: "not_yet" });
    }

    quiet?.abort();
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

    const given = holds.areLeft() ? "give back with holds" : "give back";

    await stepDown(isDone === true ? given : "leave");
  }

  function mayShow(): boolean {
    if (quiet !== undefined || stopped.signal.aborted) {
      return false;
    }

    const answer = kept.mayShow();

    if (answer === true) {
      return true;
    }

    const over = new AbortController();

    quiet = over;
    void speakAgain(answer, over);
    void sayQuiet(over.signal);

    return false;
  }

  async function speakAgain(answer: Promise<boolean>, over: AbortController): Promise<void> {
    const isOwner = await answer.catch((error: unknown) => {
      report(new Broken("the room cannot ask if the canvas is still its own", { cause: error }));

      return false;
    });

    over.abort();
    quiet = undefined;

    if (!isOwner) {
      void stepDown();

      return;
    }

    for (const { state: isAt, reader, stopWaiting } of connections) {
      if (isAt === "joining") {
        stopWaiting();
      }

      reader?.more();
    }

    drags.goOn();
    holds.goOn();
  }

  function sayLater(reason: LaterReason): void {
    for (const { reader, newest } of connections) {
      if (newest > 0) {
        reader?.later(newest, reason);
      }
    }
  }

  async function sayQuiet(over: AbortSignal): Promise<void> {
    let waited = quietTimes.tellAfterMs;

    await clock.sleep(waited, over);

    while (!over.aborted && waited < quietTimes.leaveMs) {
      if (full === undefined && tooLong === undefined) {
        sayLater(LaterReason.quiet);
      }

      const next = Math.min(quietTimes.tellMs, quietTimes.leaveMs - waited);

      await clock.sleep(next, over);
      waited += next;
    }

    if (over.aborted) {
      return;
    }

    for (const connection of connections) {
      turnAway(connection, ReconnectReason.steppedDown);
    }
  }

  function hearSpace(isFull: boolean): void {
    if (!isFull) {
      full?.abort();
      full = undefined;
    } else if (full === undefined) {
      full = new AbortController();
      void sayFull(AbortSignal.any([full.signal, stopped.signal]));
    }
  }

  async function sayFull(over: AbortSignal): Promise<void> {
    while (!over.aborted) {
      sayLater(LaterReason.storageFull);
      await clock.sleep(rate.tellMs, over);
    }
  }

  function turnAway(connection: Connection, reason: ReconnectReason): void {
    send(connection, { case: "reconnect", value: { reason } });
    drop(connection);
  }

  const older = newOlder(
    readOlder,
    () => {
      for (const { reader } of connections) {
        reader?.more();
      }
    },
    memory.keptPieceBytes,
  );

  async function readOlder(after: number): Promise<ReadonlyArray<Uint8Array> | undefined> {
    for (let attempt = 1; !stopped.signal.aborted; attempt += 1) {
      const reading = await answerTo(
        () => host.journal.read({ ...owner, log: "" }, after),
        clock,
        stopped.signal,
      );

      if (reading?.tag === "entries" && reading.entries.length > 0) {
        return reading.entries.map(({ entry }) => entry);
      }

      if (reading !== undefined) {
        if (reading.tag === "restored") {
          restored();
        } else if (reading.tag !== "other_fence") {
          report(
            new Broken(`the entries after ${after} are gone from the journal: ${reading.tag}`),
          );
        }

        void stepDown();

        return undefined;
      }

      await pauseAfter(attempt, clock, stopped.signal);
    }

    return undefined;
  }

  const hidden = host.hidden?.(canvas);

  function forReaders(entry: Uint8Array): Uint8Array | undefined {
    try {
      return hidden === undefined || hidden.size === 0 ? entry : withoutHidden(entry, hidden);
    } catch (error) {
      report(new Broken("an entry cannot go to readers", { cause: error }));
      void stepDown();

      return undefined;
    }
  }

  const pieces = sharePieces(
    log,
    older,
    () => connections.values().some(({ reader }) => reader?.isBehind() === true),
    memory.keptPieceBytes,
    forReaders,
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
    { answers: decidedAnswers, toSend }: Released,
    group: ReadonlyArray<Submission>,
    positions: ReadonlyArray<number>,
  ): void {
    const before = log.head();

    const answers = decidedAnswers.map((answer) =>
      answer.outcome.case === "forgotten"
        ? { ...answer, outcome: { ...answer.outcome, value: { upTo: before } } }
        : answer,
    );

    log.push(toSend?.entries ?? []);
    length.grow(toSend?.entries ?? []);
    keeper?.grow(toSend?.entries ?? []);

    const wrong = findWrong(answers, group, log, positions);

    if (wrong === undefined && observer?.settledRefusal) {
      for (const [index, { proposal }] of group.entries()) {
        if (answers[index]?.outcome.case === "refused") {
          observer.settledRefusal(proposal.edit);
        }
      }
    }

    for (const connection of connections) {
      if (connection.state === "live") {
        tell(connection, wrong === undefined ? answers : [], group, before);
      }
    }

    if (wrong !== undefined) {
      setAside(group, wrong);

      return;
    }

    look.remember(
      group.flatMap(({ named }, index) => {
        const position = positions[index] ?? 0;

        return position === 0 ? [] : [{ ...named, position }];
      }),
    );

    for (const [index, { proposal, free, cost }] of group.entries()) {
      const outcome = answers[index]?.outcome;
      const position = outcome?.case === "saved" ? outcome.value.position : 0;

      free();

      if (outcome?.case !== "refused") {
        cost(position > before ? (log.at(position)?.length ?? 0) : 0);
      }

      letGo(traps, proposal.edit);
      answered(proposal.edit, outcome?.case === "saved");
    }
  }

  function answerFound(
    { from, name, free, cost, proposal }: Submission,
    outcome: AnswerOutcome,
    needsClaim = true,
  ): void {
    const { clientId, number } = proposal.edit;
    const value = { clientId, editNumber: number, outcome };

    letGo(traps, proposal.edit);
    answered(proposal.edit, outcome.case === "saved");
    cost(0);

    if (outcome.case !== "saved" && needsClaim) {
      refusals.get(name)?.free();
      refusals.set(name, { to: from, value, free });

      return;
    }

    free();

    if (from.state === "live") {
      from.reader?.answer(value);
    }
  }

  function forgetAway({ away, client }: Connection, below: number): void {
    const gone = new Set(
      [...away].filter(
        ({ from, proposal }) => from.client !== client || proposal.edit.number < below,
      ),
    );

    if (gone.size > 0) {
      forgetWaiting((each) => gone.has(each));
    }

    for (const each of gone) {
      away.delete(each);
    }

    if (gone.size > 0 && !stopped.signal.aborted) {
      answerAll();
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

      look.forget(each);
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

  function keepWaiting(submission: Submission): void {
    const { from, proposal, cost } = submission;

    forget(submission);
    cost(0);

    if (from.state === "live") {
      waiters.wait(from, proposal.edit.number, (number) => {
        from.reader?.later(number, LaterReason.readOnly);
      });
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

  function decided(released: Released, group: Array<Submission>): Decision {
    const { length } = released.answers;
    const wrong = findWrong(released.answers, group.slice(0, Math.max(length, 1)), log);

    if (wrong !== undefined) {
      return setAside(group, wrong);
    }

    keepOnly(group, length);

    return { released, isOwner: false, positions: [] };
  }

  function keepOnly(group: Array<Submission>, count: number): void {
    const others = group.splice(count);
    const most = others.length > 0 ? 0 : mostEdits;

    mostEdits = Math.min(Math.max(most, count * limits.growth), limits.proposals);

    if (others.length > 0) {
      putBack(others);
      const taken = group.map(({ proposal }) => proposal);

      observer?.tookOnly(taken);
      holds.tookOnly(taken);
    }
  }

  function decideAlone(group: ReadonlyArray<Submission>): void {
    for (const each of group) {
      each.bytes = Infinity;
    }

    putBack(group);
  }

  function putBack(group: ReadonlyArray<Submission>): void {
    waiting.unshift(...group);

    for (const each of group) {
      if (!waitingByName.has(each.name)) {
        waitingByName.set(each.name, each);
      }
    }
  }

  function askToDecide(
    group: ReadonlyArray<Submission>,
    grants: ReadonlyArray<Grant>,
    savedAt: number,
    heldIds: Array<string>,
  ): CoreOutputKind {
    const edits = group.map(({ proposal }) => proposal.edit);

    const proposals = group.map(({ proposal }) => ({
      ...proposal,
      edit: inThisHistory(proposal.edit),
    }));

    const access = grants.every(
      ({ source, can }) => source === GrantSource.trusted && can === undefined,
    )
      ? undefined
      : { grants };

    try {
      const output = ask(core, {
        case: "decide",
        value: { proposals, savedAt, heldIds, access },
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

  function grantFor(from: Connection, now: number): Grant | undefined {
    if (from.state === "offline") {
      return now < from.countsUntil ? from.lastGrant : undefined;
    }

    return isWelcome(from, now) ? authority(from.peer)?.grant : undefined;
  }

  function refuseStart({ proposal: { edit }, from }: Submission): AnswerOutcome | undefined {
    const isRefused =
      edit.request?.kind.case === "startRun" && from.peer.pass?.startsRuns === false;

    return isRefused
      ? (findInLog(edit, log) ?? {
          case: "refused",
          value: { reason: RefusalReason.unknownKind },
        })
      : undefined;
  }

  function answerKnown(group: ReadonlyArray<Submission>): Array<Submission> {
    return group.filter((each) => {
      const verdict = look.judge(each);

      const outcome =
        verdict.tag === "there"
          ? verdict.outcome
          : (refuseStart(each) ?? answerFromLog(traps, each.proposal.edit, log));

      if (outcome !== undefined) {
        answerFound(each, outcome, verdict.tag !== "there" || verdict.needsClaim);
      }

      return outcome === undefined;
    });
  }

  function settleKnown(
    stored: ReadonlyArray<Submission>,
    edits: ReadonlyArray<Known | undefined>,
  ): boolean {
    const named = edits.filter((each) => each !== undefined);

    report(new Broken("the log already has an edit that the room was about to store"));

    if (
      named.some(({ position }) => position > log.head()) ||
      (stored.length === 1 && named.length === 0)
    ) {
      void stepDown();

      return false;
    }

    for (const [index, each] of stored.entries()) {
      each.seen = { head: log.head(), start: 1, found: edits[index] };
    }

    return true;
  }

  async function decide(group: Array<Submission>, grants: ReadonlyArray<Grant>): Promise<Decision> {
    if (group.some(blocked)) {
      putBack(group);

      return nothing;
    }

    const proposals = group.map((each) => each.proposal);

    observer?.opening(proposals);

    try {
      const held = holds.opened(proposals);
      const decision = await decideWith(group, grants, held.ids);
      let last = 0;

      for (const { answer, indexes } of decision.released?.held ?? []) {
        const each = group[answer - 1];

        if (!each || answer <= last) {
          throw Error("invalid held answer");
        }

        each.held = held.of(indexes);
        last = answer;
      }

      return decision;
    } finally {
      observer?.closed();
    }
  }

  async function decideWith(
    group: Array<Submission>,
    grants: ReadonlyArray<Grant>,
    heldIds: Array<string>,
  ): Promise<Decision> {
    const savedAt = nextTime();
    const output = askToDecide(group, grants, savedAt, heldIds);

    if (output.case === "fault" && output.value === Fault.accessEnded) {
      void stepDown();

      return nothing;
    }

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

    keepOnly(group, decidedEdits.length);

    const edits = group.flatMap(({ named }, index) => {
      const position = decidedEdits[index]?.position ?? 0;
      const { madeAt, random, digest } = named;

      return position === 0 ? [] : [{ madeAt, random, digest, position }];
    });

    const batchId = newId();

    if (group.some(blocked)) {
      ask(core, { case: "dropped", value: { head, reason: DropReason.forget } });
      putBack(group);

      return nothing;
    }

    const outcome = await store(
      journal,
      { ...owner, log: "", expectedHead, batchId, entries, edits },
      clock,
      stopped.signal,
      (next) => {
        state = stopped.signal.aborted ? state : next;
      },
      mayShow,
      hearSpace,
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

    if (outcome.tag === "known") {
      const stored = group.filter((_, index) => (decidedEdits[index]?.position ?? 0) > 0);

      ask(core, { case: "dropped", value: { head, reason: DropReason.forget } });

      if (settleKnown(stored, outcome.edits)) {
        decideAlone(group);
      }

      return nothing;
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
    if (!(await stillOwns(journal, owner, clock, stopped.signal, mayShow))) {
      void stepDown();
    }
  }

  async function sendSave({ log: artifact, expectedHead, entry, edit }: Sending) {
    if (artifact === "") {
      throw new Error("a save names no artifact, and the log without a name is the canvas");
    }

    if (
      stopping !== undefined ||
      stopped.signal.aborted ||
      ending.size > 0 ||
      opened.unreadUpTo !== undefined
    ) {
      return "stepped down";
    }

    const batchId = newId();

    if (ending.size > 0 || stopped.signal.aborted) {
      return "stepped down";
    }

    const sent = Promise.withResolvers<Awaited<ReturnType<typeof store>>>();
    saving.add(sent.promise);
    sent.resolve(
      store(
        journal,
        { ...owner, log: artifact, expectedHead, batchId, entries: [entry], edits: [edit] },
        clock,
        stopped.signal,
        () => {},
        mayShow,
      ),
    );

    const { tag } = await sent.promise.finally(() => {
      saving.delete(sent.promise);
      noteUse();
    });

    if (tag === "stepped down" || tag === "known") {
      void stepDown();

      return "stepped down";
    }

    return tag;
  }

  type LastAnswer = { to: Connection; message: ServerMessageKind };

  async function savedBeforeEnd(request: EndAccess): Promise<Array<LastAnswer>> {
    const answers: Array<LastAnswer> = [];

    for (const to of connections) {
      if (!affected(to.peer.sender, request) || to.state !== "live") {
        continue;
      }

      if (!request.endsRuns && to.peer.pass === undefined) {
        continue;
      }

      const edits = [...to.unanswered.values()];

      for (let index = 0; index < edits.length; index += looks.asked) {
        stopped.signal.throwIfAborted();
        const group = edits.slice(index, index + looks.asked);

        const answer = await accessLog
          .find(storedUpTo(), group, { ms: accessLookup.answerMs, tries: Infinity })
          .catch((error: unknown) => {
            stopped.signal.throwIfAborted();
            throw error;
          });

        if (answer.head !== storedUpTo()) {
          throw new Broken("the log changed before a removal");
        }

        for (const [at, { editNumber, random, digest, asked }] of group.entries()) {
          const saved = answer.edits[at];

          if (saved !== undefined && saved.digest.join() === digest.join()) {
            const outcome = { case: "saved", value: { position: saved.position } } as const;

            const message: ServerMessageKind = asked
              ? { case: "found", value: { editNumber, random, outcome } }
              : { case: "answer", value: { clientId: to.client, editNumber, outcome } };

            answers.push({ to, message });
          }
        }
      }
    }

    return answers;
  }

  function finalMessage(to: Connection, message: ServerMessageKind): void {
    const { pass } = to.peer;

    if (
      to.state === "offline" ||
      !mayShow() ||
      (pass !== undefined && (pass.current()?.endsAt ?? 0) <= clock.now())
    ) {
      return;
    }

    try {
      to.peer.send(encode(message));
    } catch (cause) {
      report(new Broken("a connection did not take its last message", { cause }));
      drop(to);
    }
  }

  async function recordEnd(request: EndAccess, finish: (answer: EndResult) => void): Promise<void> {
    await Promise.all([...saving]);
    stopped.signal.throwIfAborted();
    const expectedHead = storedUpTo();
    generation += 1;
    const answers = await savedBeforeEnd(request);
    stopped.signal.throwIfAborted();
    const savedAt = nextTime();
    const output = ask(core, { case: "endAccess", value: { ...request, savedAt } });

    if (
      output.case !== "toStore" ||
      output.value.expectedHead !== expectedHead ||
      output.value.decided.length !== 0 ||
      output.value.entries.length !== 1
    ) {
      throw new Broken("the core did not give one end of access at the next position");
    }

    const { entries } = output.value;
    const [bytes] = entries;
    const entry = bytes === undefined ? undefined : decodeEntry(bytes);

    if (
      !entry?.ok ||
      entry.value.format !== format ||
      entry.value.writers.length !== 0 ||
      entry.value.savedAt !== savedAt ||
      entry.value.kind.case !== "accessEnded" ||
      !sameEnd(request, entry.value.kind.value)
    ) {
      throw new Broken("the core gave another end of access");
    }

    const result = await store(
      journal,
      { ...owner, log: "", expectedHead, entries, batchId: newId(), edits: [] },
      clock,
      stopped.signal,
      (next) => {
        if (!stopped.signal.aborted) {
          state = next;
        }
      },
      mayShow,
      hearSpace,
    );

    if (stopped.signal.aborted || result.tag !== "stored" || result.head !== expectedHead + 1) {
      void stepDown();

      return;
    }

    state = "serving";
    const position = result.head;
    const released = releasedFrom(ask(core, { case: "stored", value: { head: position } }));

    if (
      released.answers.length !== 0 ||
      released.toSend?.after !== expectedHead ||
      released.toSend.entries.length !== 1 ||
      released.toSend.entries[0]?.join() !== bytes?.join()
    ) {
      throw new Broken("the core did not release the stored end of access");
    }

    noteEnd(opened.ends, opened.requests, position, request);
    forgetWaiting(
      ({ proposal, from }) =>
        affected(proposal.sender, request) &&
        (request.endsRuns ||
          from.peer.pass !== undefined ||
          from.lastGrant?.source === GrantSource.signed),
    );

    for (const { to, message } of answers) {
      finalMessage(to, message);
    }

    for (const connection of connections) {
      if (
        affected(connection.peer.sender, request) &&
        (request.endsRuns || connection.peer.pass !== undefined)
      ) {
        finalMessage(connection, {
          case: "reconnect",
          value: { reason: ReconnectReason.passNeeded },
        });
        drop(connection);
      }
    }

    release(released, [], []);
    questions.goOn();
    finish({ tag: "stored", position, history: claim.history });
  }

  async function recognizes(request: EndAccess): Promise<boolean> {
    const prefix = requests.prepare(storedUpTo());

    if (prefix !== undefined) {
      await prefix;
    }

    return (await requests.retained(request, storedUpTo())) !== undefined;
  }

  function endAccess(request: EndAccess, shut: (checking: boolean) => void): Promise<EndResult> {
    const key = request.requestId.join();
    const pending = looking.get(key);

    if (pending !== undefined) {
      return sameEnd(pending.request, request)
        ? pending.result
        : Promise.reject(
            new RequestConflict("another end of access has this request id in flight"),
          );
    }

    const result = Promise.withResolvers<EndResult>();
    looking.set(key, { request, result: result.promise });
    result.resolve(
      prepareEnd(request, shut).finally(() => {
        looking.delete(key);
      }),
    );

    return result.promise;
  }

  async function prepareEnd(
    request: EndAccess,
    shut: (checking: boolean) => void,
  ): Promise<EndResult> {
    noteUse();
    const local = opened.unreadUpTo !== undefined && request.endsRuns;
    const indexed = opened.requests.has(request.requestId.join());

    if (!indexed) {
      if (local) {
        shut(requests.needsPrefix());
      }

      const prefix = requests.prepare(storedUpTo());

      if (prefix !== undefined) {
        try {
          await prefix;
        } catch (cause) {
          if (stopped.signal.aborted && cause === stopped.signal.reason) {
            return { tag: "not_yet" };
          }

          if (!local) {
            throw cause;
          }

          report(new Broken("could not check a local removal", { cause }));
        }
      }
    }

    if (stopping !== undefined || stopped.signal.aborted) {
      return { tag: "not_yet" };
    }

    if (opened.requests.has(request.requestId.join())) {
      let known: number | undefined;

      try {
        known = await requests.retained(request, storedUpTo());
      } catch (cause) {
        if (stopped.signal.aborted && cause === stopped.signal.reason) {
          return { tag: "not_yet" };
        }

        throw cause;
      }

      if (known !== undefined) {
        const held = await answerTo(() => journal.renew(owner), clock, stopped.signal);

        if (held === "lost") {
          void stepDown();
        }

        if (held !== "held" || stopped.signal.aborted) {
          return { tag: "not_yet" };
        }

        return { tag: "stored", history: claim.history, position: known };
      }
    }

    if (stopping !== undefined || stopped.signal.aborted) {
      return { tag: "not_yet" };
    }

    if (opened.unreadUpTo !== undefined) {
      if (local && indexed) {
        shut(false);
      }

      const held = await answerTo(() => journal.renew(owner), clock, stopped.signal);

      if (held === "lost") {
        void stepDown();
      }

      return { tag: held === "held" && request.endsRuns ? "out_here_only" : "not_yet" };
    }

    const result = Promise.withResolvers<EndResult>();

    let cancel: (() => void) | undefined;

    function startWait(): void {
      cancel = later(clock, claims.lastsMs, () => {
        void stepDown();
      });
    }

    function finish(answer: EndResult): void {
      cancel?.();
      ending.delete(call);

      if (!stopped.signal.aborted) {
        const [next] = ending;
        next?.startWait();
      }

      result.resolve(answer);

      if (!stopped.signal.aborted) {
        for (const connection of connections) {
          if (affected(connection.peer.sender, request)) {
            connection.reader?.more();
          }
        }
      }
    }

    const call = { request, finish, startWait };
    ending.add(call);

    if (ending.size === 1) {
      startWait();
    }

    answerAll();

    return result.promise;
  }

  async function waitForRemoval(answer: EndResult): Promise<EndResult> {
    if (answer.tag === "stored") {
      const left = kept.removalWaitMs?.() ?? began + claims.lastsMs + kept.marginMs - kept.steady();

      if (left > 0) {
        await clock.sleep(left, stopped.signal);

        if (
          !stopped.signal.aborted &&
          (await answerTo(() => journal.renew(owner), clock, stopped.signal)) !== "held"
        ) {
          void stepDown();
        }
      }

      if (stopped.signal.aborted) {
        return { tag: "not_yet" };
      }
    }

    return answer;
  }

  async function answerNext(): Promise<boolean> {
    let hasDecided = refusals.size > 0;

    for (const [name, refusal] of refusals) {
      refusalsInQuestion.set(name, refusal);
    }

    refusals.clear();

    const decided: Array<{
      released: Released;
      group: ReadonlyArray<Submission>;
      positions: ReadonlyArray<number>;
    }> = [];

    const startedAt = clock.now();
    const isOver = () => Math.abs(clock.now() - startedAt) >= limits.roundMs;
    let isConfirmed = false;
    let hasGroup = false;

    while (
      !isConfirmed &&
      !stopped.signal.aborted &&
      ending.size === 0 &&
      stopping === undefined &&
      !(hasGroup && isOver())
    ) {
      if (needsTurn && waiting.length > 0) {
        await host.nextTurn();
        needsTurn = false;

        continue;
      }

      endOldPasses();

      const taken = takeGroup(waiting, isReady, mostEdits, ({ from, proposal }) =>
        stops(from.peer, proposal.edit),
      );

      if (taken.length === 0) {
        break;
      }

      hasDecided = true;
      hasGroup = true;

      for (const each of taken) {
        if (waitingByName.get(each.name) === each) {
          waitingByName.delete(each.name);
        }
      }

      const remaining = answerKnown(taken);

      const now = clock.now();
      const grants: Array<Grant> = [];

      const group = remaining.filter((each) => {
        const grant = grantFor(each.from, now);

        if (!grant) {
          forget(each);
          each.cost(0);

          return false;
        }

        grants.push(grant);

        return true;
      });

      if (opened.unreadUpTo !== undefined) {
        for (const each of group) {
          keepWaiting(each);
        }
      }

      if (group.length === 0 || opened.unreadUpTo !== undefined) {
        continue;
      }

      const { released, isOwner, positions } = await decide(group, grants);

      holds.closed();
      needsTurn = true;
      isConfirmed = isOwner;

      if (released !== undefined && decided.length === 0 && released.answers.every(needsNoClaim)) {
        release(released, group, positions);
      } else if (released !== undefined) {
        decided.push({ released, group, positions });
      }
    }

    if (!isConfirmed && decided.length + refusalsInQuestion.size > 0) {
      await confirmClaim();
    }

    if (stopped.signal.aborted) {
      return false;
    }

    for (const { released, group, positions } of decided) {
      release(released, group, positions);
    }

    for (const [name, { to, value, free }] of refusalsInQuestion) {
      refusalsInQuestion.delete(name);
      free();
      to.reader?.answerAfter(log.head(), value);
      to.reader?.more();
    }

    if (hasDecided) {
      questions.goOn();
    }

    return hasDecided;
  }

  function answerQuestion({ from, question }: Inquiry<Connection>, verdict: Settled): void {
    const { editNumber, random } = question;

    const outcome: FoundOutcome =
      verdict.tag === "not there"
        ? { case: "notInLog", value: { upTo: verdict.upTo } }
        : verdict.outcome.case === "saved" || verdict.outcome.case === "refused"
          ? verdict.outcome
          : { case: "cannotTell", value: {} };

    from.reader?.found({ editNumber, random, outcome });
  }

  function takeQuestions(connection: Connection): void {
    while (connection.questions.length > 0 && connection.reader?.takesEdit() === true) {
      for (const question of connection.questions.splice(0, 1)) {
        connection.reader.expectAnswer();
        questions.add(connection, question);
      }
    }
  }

  function answerAll(): void {
    hasNews = true;

    if (!isDeciding) {
      isDeciding = true;
      deciding = decideAll();
    }
  }

  async function decideAll(): Promise<void> {
    gaps.begin();
    needsTurn = false;

    try {
      while (hasNews && !stopped.signal.aborted && stopping === undefined) {
        const [call] = ending;

        if (call !== undefined) {
          await recordEnd(call.request, call.finish);
          continue;
        }

        hasNews = false;
        hasNews = (await answerNext()) || hasNews;
        gaps.pass();
      }
    } catch (error) {
      if (error !== stopped.signal.reason) {
        report(new Broken(`the room "${canvas}" stopped`, { cause: error }));
      }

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

      return [...connections].flatMap(({ state: isAt, client, reader, canDragGroups }) =>
        isAt === "live" && reader !== undefined
          ? [{ client, canDragGroups, send: reader.openRound() }]
          : [],
      );
    },
    pending,
    mayShow,
    shares.left,
    memory.dragObjects,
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

  const isOpenElsewhere = (client: string, page: string): boolean =>
    connections
      .values()
      .some((each) => each.state === "live" && each.client === client && each.page !== page);

  async function admit(
    connection: Connection,
    hello: Hello,
    oldestOpenEdit: number,
  ): Promise<void> {
    while (!mayShow()) {
      await new Promise<void>((resolve) => {
        connection.stopWaiting = resolve;
      });

      if (connection.state !== "joining") {
        return;
      }
    }

    const { sender, pass } = connection.peer;
    const page = JSON.stringify([sender.id, sender.agent?.personId, hello.page.join()]);

    const limit = deadline(clock, joinAnswerMs, "the list of client ids");
    let client = hello.clientId;

    try {
      const isKnown =
        client !== "" &&
        (await limit.answer(clients.knows(canvas, client, sender))) &&
        !isOpenElsewhere(client, page);

      if (!isKnown) {
        client = newId();
        await limit.answer(clients.remember(canvas, client, sender));
      }
    } finally {
      limit.stop();
    }

    if (connection.state !== "joining") {
      return;
    }

    const after = hello.historyId === claim.history ? hello.position : 0;

    const head = Math.max(log.head(), Math.min(after, opened.unreadUpTo ?? 0));

    if (after > head) {
      drop(connection);

      return;
    }

    for (const older of connections) {
      const isSamePage = older.page === page;

      if (older !== connection && (older.client === client || isSamePage)) {
        if (isSamePage) {
          older.away.clear();
        }

        drop(older);
      }
    }

    const live = connections.values().filter((each) => each.state === "live");

    if (Array.from(live).length >= memory.connections) {
      turnAway(connection, ReconnectReason.full);

      return;
    }

    connection.client = client;
    connection.canDragGroups = hello.groupDrags !== undefined;
    connection.page = page;
    connection.state = "live";

    for (const each of waiting) {
      if (each.from.page === page) {
        each.isAway = true;
        connection.away.add(each);
      }
    }

    forgetAway(connection, oldestOpenEdit);
    connection.reader = openReader(after, {
      ...{ pieces, clock, newMark: host.newMark, windows, borrow },
      mayShow: () => !closingPeer(connection.peer) && mayShow(),
      answered: (number) => {
        connection.unanswered.delete(number);
      },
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
          ...{ you: sender, clientId: client, groupDrags: {} },
          ...{ historyId: claim.history, position: head, unreadUpTo: opened.unreadUpTo ?? 0 },
        },
      },
      pass === undefined ? undefined : rightsOf(connection.peer),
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
        : shares.take(connection.client, arrived.bytes + eachBytes);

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
        same.isAway = false;
        connection.away.delete(same);
        connection.reader?.expectAnswer();
      }

      if (!isReady(same)) {
        return;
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
    } else if (!wait(connection, arrived, outcome, mayPass, paid)) {
      return;
    }

    answerAll();
  }

  function wait(
    connection: Connection,
    { proposal, bytes, cost }: Arrived,
    outcome: AnswerOutcome | undefined,
    mayPass: boolean,
    paid: (() => void) | undefined,
  ): boolean {
    const { edit } = proposal;
    const { clientId, madeIn, madeAt, random, digest } = edit;
    const name = nameOf(edit);
    const size = outcome === undefined ? bytes : 0;

    const free =
      paid ?? (connection.isFull && !mayPass ? undefined : shares.take(clientId, size + eachBytes));

    if (free === undefined) {
      connection.isFull = true;
      cost(0);
      pending.skipped(edit);

      return false;
    }

    connection.reader?.expectAnswer();

    const isAlone = traps.alone.has(name) || traps.held.has(name);

    const next = {
      ...{ proposal, bytes: isAlone ? Infinity : bytes },
      ...{
        from: connection,
        name,
        free,
        cost,
        isAway: false,
        isAsking: false,
        seen: undefined,
      },
      named: { madeIn, madeAt, random, digest },
    };

    waiting.push(next);
    waitingByName.set(name, next);
    pending.willAnswer(edit);

    return isReady(next);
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

  function forget({ from, free, proposal: { edit } }: Submission): void {
    free();
    pending.forget(edit);

    if (!pending.has(edit.clientId, edit.number)) {
      drags.answered(edit, false);
    }

    from.reader?.expectNoAnswer();
  }

  function rememberOpen(connection: Connection, question: Question, asked: boolean): void {
    if (
      connection.unanswered.size < openNumbers ||
      connection.unanswered.has(question.editNumber)
    ) {
      connection.unanswered.set(question.editNumber, { ...question, asked });
    }
  }

  function take(connection: Connection, message: ClientMessage, bytes: number): void {
    const { kind, oldestOpenEdit } = message;
    const { pass } = connection.peer;

    if (!isWelcome(connection)) {
      if (connection.state === "hello" && closingPeer(connection.peer)) {
        finalMessage(connection, {
          case: "reconnect",
          value: { reason: ReconnectReason.passNeeded },
        });
        drop(connection);
      }

      return;
    }

    for (const number of connection.unanswered.keys()) {
      if (number < oldestOpenEdit) {
        connection.unanswered.delete(number);
      }
    }

    forgetAway(connection, oldestOpenEdit);

    if (
      kind.case === "hello" &&
      connection.state === "hello" &&
      kind.value.protocol === protocol &&
      kind.value.page.length === pageBytes
    ) {
      connection.state = "joining";
      connection.stopWaiting();
      admit(connection, kind.value, oldestOpenEdit).catch((error: unknown) => {
        const isLate = Error.isError(error) && error.name === "NoAnswer";

        if (connection.state === "joining" || !isLate) {
          report(new Broken("a client could not join", { cause: error }));
        }

        drop(connection);
      });
    } else if (
      kind.case === "hello" &&
      connection.state === "hello" &&
      kind.value.protocol !== protocol
    ) {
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
      (kind.case === "drag" && needsApproval(connection.peer)) ||
      (pass !== undefined &&
        ((kind.case === "drag" && pass.may("drag") !== "yes") ||
          (kind.case === "hold" && !kind.value.over && pass.may("hold") !== "yes")))
    ) {
      return;
    } else if (kind.case === "drag" && connection.state === "live") {
      const [sender, clientId] = [connection.peer.sender, connection.client];

      drags.take({ sender, clientId, drag: kind.value }, bytes);
    } else if (kind.case === "hold" && connection.state === "live") {
      if (!host.grantsHolds) {
        return;
      }

      mayShow();

      const { client, reader } = connection;

      const tell = (granted: HoldGranted, until: number) => {
        observer?.granted(connection, client, kind.value, until);
        reader?.granted(granted);
      };

      if (kind.value.over) {
        observer?.released(connection, kind.value.grab);
      }

      holds.ask(connection, { client, sender: connection.peer.sender, tell }, kind.value);
    } else if (kind.case === "ping" && connection.state === "live") {
      connection.reader?.pong();
    } else if (kind.case === "mark" && connection.reader?.confirm(kind.value.bytes) === true) {
      takeHeld(connection);
      takeQuestions(connection);
    } else if (
      kind.case === "question" &&
      connection.state === "live" &&
      connection.questions.length < openEdits
    ) {
      rememberOpen(connection, kind.value, true);
      connection.questions.push(kind.value);
      connection.newest = Math.max(connection.newest, kind.value.editNumber);
      takeQuestions(connection);
    } else if (
      kind.case === "edit" &&
      connection.state === "live" &&
      kind.value.clientId === connection.client &&
      kind.value.number - oldestOpenEdit < openNumbers &&
      hasOwnDigest(kind.value, host.digest)
    ) {
      const proposal = { sender: connection.peer.sender, oldestOpenEdit, edit: kind.value };

      const { number, digest, madeAt, madeIn, random } = kind.value;
      rememberOpen(connection, { editNumber: number, digest, madeAt, madeIn, random }, false);
      drags.passedBy(kind.value);

      payAndTake(connection, { proposal, bytes, cost: () => {} });
      connection.newest = Math.max(connection.newest, kind.value.number);
    } else if (kind.case !== "drag" && kind.case !== "hold") {
      drop(connection);
    }
  }

  kept.lost.addEventListener("abort", whenLost, { once: true });

  if (kept.lost.aborted) {
    void stepDown();
  }

  const keeper =
    host.snapshots === undefined || traps.hasLostSnapshots || opened.unreadUpTo !== undefined
      ? undefined
      : keepSnapshots({
          ...{
            host: host.snapshots,
            owner,
            core,
            log,
            damaged: opened.damaged,
            gaps,
            place,
            clock,
            newId,
            ...{ report, restored },
            stepDown: () => {
              void stepDown();
            },
          },
          stopped: stopped.signal,
          trapped: (cause) => {
            blameSnapshot(cause);
            void stepDown();
          },
          isUrgent: () => tooLong !== undefined,
          checked: hearChecked,
        });

  const unused =
    host.keepsUnused === true
      ? undefined
      : whenUnused({
          ...{ clock, stopped: stopped.signal, end: start.unused },
          isBusy: () =>
            isDeciding ||
            looking.size > 0 ||
            waiting.length + saving.size > 0 ||
            keeper?.isAtWork() === true ||
            start.isAwaited(),
        });

  noteUse();

  if (opened.unreadUpTo === undefined) {
    length.tell();
  }

  return {
    state: () => state,
    ...{ ended, reached, endedAt, recognizes, endAccess, waitForRemoval },
    readOnly: opened.unreadUpTo !== undefined,
    isUsed: noteUse,
    stepDown: () => {
      void stepDown();
    },
    stop: () => (stopping ??= stop()),
    get door(): Door {
      const issued = generation;
      const current = () => issued === generation && ending.size === 0;

      return {
        ...{ owner, ended: stopped.signal, reached, endedAt },
        send: (save) => (current() ? sendSave(save) : Promise.resolve("stepped down")),
        renew: async () => {
          noteUse();
          await confirmClaim();
        },
        isOpen: () =>
          current() &&
          stopping === undefined &&
          opened.unreadUpTo === undefined &&
          !stopped.signal.aborted,
      };
    },
    join: (peer) => {
      const connection: Connection = {
        ...{ peer, state: "hello", client: "", reader: undefined, line: undefined, held: [] },
        ...{ page: "", questions: [], away: new Set(), unanswered: new Map() },
        ...{ hasDropped: false, isFull: false, isHeld: false, newest: 0, debtor: undefined },
        ...{ isPassWanted: false, countsUntil: Infinity, canDragGroups: false },
        stopWaiting: () => {},
      };

      const early = connections.values().filter((each) => each.state !== "live");

      if (state === "stepped down" || stopping !== undefined) {
        drop(connection);
      } else if (Array.from(early).length >= memory.connections) {
        turnAway(connection, ReconnectReason.full);
      } else {
        connection.stopWaiting = later(clock, silenceMs, () => {
          drop(connection);
        });
        connections.add(connection);
        noteUse();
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
        isDragPlace,
      );

      connection.line = line;

      peer.pass?.enter(
        { history: claim.history, position: storedUpTo, endedAt },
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
