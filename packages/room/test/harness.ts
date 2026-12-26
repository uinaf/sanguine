import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setImmediate } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import type {
  Answer as Stored,
  Batch,
  Finding,
  ClaimingJournal,
  Journal,
  Owner,
  Place,
  Reading,
  Snapshots,
} from "@sanguine.build/journal";
import { openSqliteJournal } from "@sanguine.build/journal/sqlite";
import {
  type Core,
  type CoreInputKind,
  CoreTrapped,
  type Proposal,
  settledIn,
} from "@sanguine.build/core";
import {
  type Change,
  type ClientMessageKind,
  decodeServerMessage,
  type Edit,
  encodeClientMessage,
  type LaterReason,
  encodeEditContent,
  type ReconnectReason,
  RefusalReason,
  type RunRequestKind,
  type ServerMessage,
} from "@sanguine.build/proto/v1";
import { expect, onTestFinished } from "vite-plus/test";

import { decodeCoreInput, encodeCoreInput } from "../../core/gen/core.ts";
import "../../core/test/whole.ts";
import { nameOfSender, newCore, senderOf } from "../../core/test/words.ts";
import { patience } from "../src/budget.ts";
import { type Newest, newOut, type Out } from "../src/out.ts";
import {
  type Claims,
  type Clock,
  type Host,
  keepWithTimer,
  openRooms,
  type Problem,
  type Rooms,
  type SnapshotHost,
  type Stranger,
} from "../src/rooms.ts";
import { takes } from "../../testing/src/takes.ts";

export type TestClock = Clock & {
  pass: (ms: number) => void;
  /** Another time on the clock. Nobody wakes for it. */
  jump: (to: number) => void;
  sleeping: () => Array<number>;
  /** Something began to sleep after the last wake. */
  hasNewWake: () => boolean;
};

/** Time passes only when a test says so. */
export function newClock(): TestClock {
  let now = 1000;
  let isNew = false;
  let sleepers: Array<{ until: number; wake: () => void }> = [];

  return {
    now: () => now,
    jump: (to) => {
      sleepers = sleepers.map(({ until, wake }) => ({ until: until - now + to, wake }));
      now = to;
    },
    sleeping: () => sleepers.map(({ until }) => until - now),
    hasNewWake: () => isNew && sleepers.length > 0,
    sleep: (ms, stopped) =>
      new Promise((resolve) => {
        const sleeper = { until: now + ms, wake: resolve };

        const wake = () => {
          sleepers = sleepers.filter((other) => other !== sleeper);
          resolve();
        };

        if (stopped.aborted) {
          resolve();
        } else {
          sleepers.push(sleeper);
          isNew = true;
          stopped.addEventListener("abort", wake, { once: true });
        }
      }),
    pass: (ms) => {
      now += ms;

      const awake = sleepers.filter(({ until }) => until <= now);

      sleepers = sleepers.filter(({ until }) => until > now);
      isNew &&= awake.length === 0;

      for (const { wake } of awake) {
        wake();
      }
    },
  };
}

/** A real core that stops at some inputs. */
export async function trappingCore(isPoison: (input: CoreInputKind) => boolean): Promise<Core> {
  const core = await newCore();

  return {
    ...core,
    step: (bytes) => {
      const input = decodeCoreInput(bytes);

      if (input.ok && isPoison(input.value.kind)) {
        throw new CoreTrapped("planted");
      }

      return core.step(bytes);
    },
  };
}

export type Damage =
  | "a trap"
  | "another text"
  | "doubled"
  | "missing"
  | "swapped"
  | "the number before"
  | "unreadable"
  | undefined;

/** A real core that gets some edits damaged, as a broken encoder of the server would send them. */
export async function damagedCore(damageOf: (proposal: Proposal) => Damage): Promise<Core> {
  const core = await newCore();

  return {
    ...core,
    step: (bytes) => {
      const input = decodeCoreInput(bytes);

      if (!input.ok || input.value.kind.case !== "decide") {
        return core.step(bytes);
      }

      const { proposals, savedAt } = input.value.kind.value;

      if (proposals.some((each) => damageOf(each) === "a trap")) {
        throw new CoreTrapped("planted");
      }

      if (proposals.some((each) => damageOf(each) === "unreadable")) {
        return core.step(new Uint8Array([255]));
      }

      const wrong = encodeCoreInput({
        kind: {
          case: "decide",
          value: {
            ...{ savedAt, heldIds: [] },
            proposals: swapped(proposals, damageOf).flatMap((each) =>
              damaged(each, damageOf(each)),
            ),
          },
        },
      });

      if (!wrong.ok) {
        throw new Error(`the test made a wrong input: ${wrong.refusal.field}`);
      }

      return core.step(wrong.bytes);
    },
  };
}

function damagedEdit({ request, ...edit }: Edit): Edit {
  const changes = edit.changes.map(withoutEnd);

  return request === undefined
    ? { ...edit, changes }
    : { ...edit, changes, request: { kind: damagedRequest(request.kind) } };
}

function damagedRequest(kind: RunRequestKind): RunRequestKind {
  switch (kind.case) {
    case "startRun":
      return { ...kind, value: { ...kind.value, name: `${kind.value.name}!` } };
    case "endRun":
      return { ...kind, value: { ...kind.value, run: kind.value.run + 1 } };
    case "undoRun":
      return { ...kind, value: { run: kind.value.run + 1 } };
    default:
      return kind;
  }
}

function swapped(
  proposals: ReadonlyArray<Proposal>,
  damageOf: (proposal: Proposal) => Damage,
): ReadonlyArray<Proposal> {
  return proposals.some((each) => damageOf(each) === "swapped")
    ? proposals.toReversed()
    : proposals;
}

function damaged(proposal: Proposal, damage: Damage): Array<Proposal> {
  const { edit } = proposal;

  switch (damage) {
    case "another text":
      return [{ ...proposal, edit: damagedEdit(edit) }];
    case "the number before":
      return [{ ...proposal, edit: { ...edit, number: edit.number - 1 } }];
    case "doubled":
      return [proposal, proposal];
    case "missing":
      return [];
    default:
      return [proposal];
  }
}

function withoutEnd(change: Change): Change {
  const { kind } = change;

  if (kind.case !== "setField" || kind.value.field.value.kind.case !== "text") {
    return change;
  }

  const { objectId, field } = kind.value;
  const text = `${field.value.kind.case === "text" ? field.value.kind.value.slice(0, -1) : ""}\u0000`;

  return {
    ...change,
    kind: {
      case: "setField",
      value: { objectId, field: { ...field, value: { kind: { case: "text", value: text } } } },
    },
  };
}

type Renewal = "held" | "lost";

type Renew = (really: () => Promise<Renewal>) => Promise<Renewal>;

type Commit = (batch: Batch, really: (batch: Batch) => Promise<Stored>) => Promise<Stored>;

type Read = (from: Place, after: number, really: Journal["read"]) => Promise<Reading>;

type Find = (really: () => Promise<Finding>) => Promise<Finding>;

export type World = {
  rooms: Rooms & Newest;
  /** Who is shut out of a canvas. */
  out: Out;
  /** For a second server on the same journal and the same clocks. */
  host: (address: string) => Host;
  /** The timer that keeps the claims has a clock of its own, which goes with this one. */
  clock: ReturnType<typeof newClock>;
  journal: ClaimingJournal & Snapshots;
  /** The file under the journal. */
  database: DatabaseSync;
  /** Every batch that the room sent, in order. */
  batches: Array<Batch>;
  problems: Array<Problem>;
  /** What the journal does with the next batches. */
  answer: (commit: Commit) => void;
  /** How often the room asked if its claim holds. */
  questions: () => number;
  /** What the journal does with the next of these questions. */
  confirm: (renew: Renew) => void;
  /** What the journal says to the next reads. */
  reads: (read: Read) => void;
  /** How many edits the room asked for in each question, in order. */
  looks: Array<number>;
  /** What the journal says to the next of these questions. */
  finds: (find: Find) => void;
  /** Whom each client id belongs to, such as `ann`, or `bot of ann` for an agent. */
  clients: Map<string, string>;
  /** What happens just before the journal takes the next claims. */
  beforeClaim: (step: () => Promise<void>) => void;
  /** Another server takes the canvas, does this, and gives it back. */
  another: (work?: (owner: Owner) => Promise<void>) => Promise<void>;
  /** The planned stop. Time passes, so that also a room without an answer ends. */
  stops: () => Promise<void>;
  close: () => Promise<void>;
};

const honest: Commit = (batch, really) => really(batch);
const reachable: Renew = (really) => really();
const asIs: Find = (really) => really();
const honestRead: Read = (from, after, really) => really(from, after);

/** What a test puts around the way in which a server keeps its claims. */
export type Around = {
  readonly claims?: (real: Claims) => Claims;
  readonly extend?: (real: ClaimingJournal["extend"]) => ClaimingJournal["extend"];
};

export function newWorld(
  changed: Partial<Host> = {},
  snapshots?: (journal: Journal & Snapshots) => SnapshotHost,
  around: Around = {},
): World {
  const folder = mkdtempSync(join(tmpdir(), "sanguine-room-"));
  const database = new DatabaseSync(join(folder, "canvas.db"));
  const timer = newClock();
  const ours = newClock();

  const clock: TestClock = {
    ...ours,
    pass: (ms) => {
      ours.pass(ms);
      timer.pass(ms);
    },
    jump: (to) => {
      ours.jump(to);
      timer.jump(to);
    },
  };

  const batches: Array<Batch> = [];
  const problems: Array<Problem> = [];
  const clients = new Map<string, string>();
  let ids = 0;
  let attempts = 0;
  let commit = honest;
  let renew = reachable;
  let questions = 0;
  let read = honestRead;
  let find: Find = asIs;
  const looks: Array<number> = [];
  let claiming: (() => Promise<void>) | undefined;

  database.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA fullfsync = ON");

  const journal = openSqliteJournal(database, () => "history");

  database.exec("PRAGMA synchronous = OFF");
  database.function("unixepoch", { varargs: true }, () => (clock.now() + 0.5) / 1000);

  const theirClock = changed.clock === undefined ? timer : changed.clock;

  const claimsOf = (address: string): Claims =>
    keepWithTimer({
      ...{ clock: theirClock, steady: theirClock.now, address },
      newId: () => `attempt-${(attempts += 1)}`,
      mayLiveAt: () => true,
      journal: {
        ...journal,
        extend: around.extend?.(journal.extend) ?? journal.extend,
        claim: async (...asked) => {
          await claiming?.();

          return journal.claim(...asked);
        },
      },
    });

  const host = (address: string): Host => ({
    claims: around.claims?.(claimsOf(address)) ?? claimsOf(address),
    journal: {
      ...journal,
      commit: (batch) => {
        batches.push(batch);

        return commit(batch, journal.commit);
      },
      renew: (owner) => {
        questions += 1;

        return renew(() => journal.renew(owner));
      },
      read: (from, after) => read(from, after, journal.read),
      find: (from, ids) => {
        looks.push(ids.length);

        return find(() => journal.find(from, ids));
      },
    },
    clients: {
      knows: async (_, client, sender) => clients.get(client) === nameOfSender(sender),
      remember: async (_, client, sender) => {
        clients.set(client, nameOfSender(sender));
      },
    },
    grantsHolds: true,
    openCore: newCore,
    newId: () => `id-${(ids += 1)}`,
    newMark: () => crypto.getRandomValues(new Uint8Array(8)),
    digest: sha256,
    nextTurn: setImmediate,
    clock,
    snapshots: snapshots?.(journal),
    report: (problem) => {
      problems.push(problem);
    },
    ...changed,
  });

  const out = newOut(clock);
  const rooms = openRooms(host("this server"), out);

  const stops = async (): Promise<void> => {
    let isOver = false;

    const stopped = rooms.stop().then(() => {
      isOver = true;
    });

    await setImmediate();

    while (!isOver) {
      clock.pass(1000);
      await setImmediate();
    }

    await stopped;
  };

  return {
    ...{ rooms, out, host, clock, journal, database, batches, problems, clients, stops, looks },
    another: async (work) => {
      const { history, fence } = await takes(journal, "canvas");
      const owner = { canvas: "canvas", history, fence };

      await work?.(owner);
      await journal.giveBack(owner, true);
    },
    answer: (next) => {
      commit = next;
    },
    questions: () => questions,
    confirm: (next) => {
      renew = next;
    },
    reads: (next) => {
      read = next;
    },
    finds: (next) => {
      find = next;
    },
    beforeClaim: (next) => {
      claiming = next;
    },
    close: async () => {
      await stops();
      database.close();
      rmSync(folder, { recursive: true, force: true });
    },
  };
}

/** The same, and it closes when the test ends. */
export function openWorld(...given: Parameters<typeof newWorld>): World {
  const world = newWorld(...given);

  onTestFinished(world.close);

  return world;
}

/** The operator took the canvas back to this position, and the log has no entry after it. */
export function restore({ database }: World, backTo: number, history = "restored"): void {
  database
    .prepare(
      `UPDATE canvas SET history = ?, extended = NULL, address = '', for_stop = 0,
        earlier = json_insert(earlier, '$[#]', json_object('history', history, 'backTo', ?))`,
    )
    .run(history, backTo);
}

export type Tab = {
  /** What the tab heard, in the words of the specification. */
  heard: Array<string>;
  /** Where each saved edit is in the log, such as `A1 at 1`, as often as the tab heard it. */
  savedAt: Array<string>;
  /** What each welcome says about saved entries that the server cannot read. */
  unreadUpTo: Array<number>;
  /** Up to where the log does not have each forgotten edit, such as `A1 up to 3`. */
  forgotten: Array<string>;
  /** A number for each message. Two messages have the same one when they share their bytes. */
  blocks: Array<number>;
  /** Every mark that it got. It sends each one back, unless it is deaf. */
  marks: Array<Uint8Array>;
  /** Its socket takes everything, but the page reads nothing and confirms nothing. */
  isDeaf: (is: boolean) => void;
  /** Why the server ended the connection, when it said so. */
  reason: () => ReconnectReason | undefined;
  /** Why its edits wait, each time that the room said it. */
  whyLater: () => ReadonlyArray<LaterReason>;
  /** How many bytes it got. */
  bytes: () => number;
  say: (kind: ClientMessageKind, oldestOpenEdit?: number) => void;
  sayBytes: (bytes: Uint8Array) => void;
  edit: (proposal: Proposal) => void;
  /** The number after its newest edit. */
  nextEdit: () => number;
  leaves: () => void;
  /** Its connection throws at the next message. */
  breaks: () => void;
  connection: () => "open" | "closed";
};

const reasonOf = (reason: RefusalReason): string | undefined =>
  Object.entries(RefusalReason).find(([, known]) => known === reason)?.[0];

/** What a message says, in the words of the specification. */
export function wordsOf({ kind }: ServerMessage): Array<string> {
  switch (kind.case) {
    case "welcome":
      return [
        `welcome ${nameOfSender(kind.value.you)} as ${kind.value.clientId} at ${kind.value.position}`,
      ];
    case "entries":
      return kind.value.entries.map((bytes, index) => {
        const { clientId, number } = settledIn(bytes) ?? { clientId: "nobody", number: 0 };

        return `entry ${kind.value.after + index + 1} is ${clientId}${number}`;
      });
    case "answer": {
      const { clientId, editNumber, outcome } = kind.value;

      const reason = outcome.case === "refused" ? reasonOf(outcome.value.reason) : undefined;

      return [
        [`${clientId}${editNumber}`, outcome.case, reason]
          .filter((word) => word !== undefined)
          .join(" "),
      ];
    }

    case "drag": {
      const { clientId, drag } = kind.value;

      const places = drag.fields.map(({ value: { kind } }) =>
        kind.case === "whole" ? kind.value : kind.case,
      );

      return [
        places.length === 0
          ? `${clientId} ends its drag of ${drag.objectId}`
          : `${clientId} drags ${drag.objectId} to ${places.join()}`,
      ];
    }

    case "part": {
      const { position, offset, size, bytes } = kind.value;

      return [`entry ${position}, ${offset} to ${offset + bytes.length} of ${size}`];
    }

    case "found": {
      const { editNumber, outcome } = kind.value;

      switch (outcome.case) {
        case "saved":
          return [`found ${editNumber} at ${outcome.value.position}`];
        case "notInLog":
          return [`found ${editNumber} not up to ${outcome.value.upTo}`];
        case "refused":
          return [`found ${editNumber} refused ${reasonOf(outcome.value.reason)}`];
        default:
          return [`found ${editNumber} ${outcome.case}`];
      }
    }

    case "mark":
      return [];
    case "rights": {
      const can = Object.entries(kind.value).filter(([, may]) => may === true);

      return [`rights ${can.map(([name]) => name).join(" ")}`];
    }

    case "holdGranted":
      return [`hold ${kind.value.grab} for ${kind.value.lifeMs}`];
    case "refusedHeld": {
      const { clientId, editNumber, held } = kind.value;

      const list = held.map(
        ({ objectId, holder, leftMs }) => `${objectId} by ${nameOfSender(holder)} for ${leftMs}`,
      );

      return [`${clientId}${editNumber} refused held: ${list.join(", ")}`];
    }

    case "later":
      return [`later ${kind.value.editNumber}`];
    default:
      return [kind.case];
  }
}

const numbers = new WeakMap<Uint8Array, number>();
let newest = 0;

function numberOf(bytes: Uint8Array): number {
  const number = numbers.get(bytes) ?? (newest += 1);

  numbers.set(bytes, number);

  return number;
}

const sha256 = (content: Uint8Array): Uint8Array =>
  new Uint8Array(createHash("sha256").update(content).digest());

/**
 * The edit with the name and the digest that a page would give it. The same words give the same ones, so
 * `A1/x` and `A1/y` are two edits, also when they change the same.
 */
export function named(edit: Edit, madeAt = 0, madeIn = "history"): Edit {
  const words = `${edit.clientId}${edit.number}/${edit.digest.join()}`;
  const random = sha256(new TextEncoder().encode(words)).slice(0, 16);

  return withDigest({ ...edit, madeIn, madeAt, random });
}

/** An edit that the schema refuses stays as it is. */
export function withDigest(edit: Edit): Edit {
  const encoded = encodeEditContent(edit);

  return encoded.ok ? { ...edit, digest: sha256(encoded.bytes) } : edit;
}

export function newTab(
  { rooms }: World,
  author: string | null = "ann",
  canvas = "canvas",
  getPass?: Stranger["getPass"],
): Tab {
  let isBroken = false;
  const heard: Array<string> = [];
  const savedAt: Array<string> = [];
  const unreadUpTo: Array<number> = [];
  const forgotten: Array<string> = [];
  const blocks: Array<number> = [];
  const marks: Array<Uint8Array> = [];
  let isDeaf = false;
  let reason: ReconnectReason | undefined;
  const whyLater: Array<LaterReason> = [];
  let received = 0;
  let connection: "open" | "closed" = "open";

  const seat = rooms.join(canvas, {
    ...(author === null ? { getPass } : { sender: senderOf(author).sender }),
    send: (bytes) => {
      if (isBroken) {
        isBroken = false;
        throw new Error("the connection is broken");
      }

      const message = decodeServerMessage(bytes);

      if (!message.ok) {
        throw new Error("the room sent a message that the schema refuses");
      }

      const { kind } = message.value;

      blocks.push(numberOf(bytes));
      received += bytes.length;
      heard.push(...wordsOf(message.value));

      if (kind.case === "reconnect") {
        ({ reason } = kind.value);
      }

      if (kind.case === "later") {
        whyLater.push(kind.value.reason);
      }

      if (kind.case === "mark") {
        marks.push(kind.value.bytes);

        if (!isDeaf) {
          queueMicrotask(() => {
            say({ case: "mark", value: kind.value });
          });
        }
      }

      if (kind.case === "answer" && kind.value.outcome.case === "forgotten") {
        const { clientId, editNumber, outcome } = kind.value;

        forgotten.push(`${clientId}${editNumber} up to ${outcome.value.upTo}`);
      }

      if (kind.case === "welcome") {
        unreadUpTo.push(kind.value.unreadUpTo);
      }

      if (kind.case === "answer" && kind.value.outcome.case === "saved") {
        const { clientId, editNumber, outcome } = kind.value;

        savedAt.push(`${clientId}${editNumber} at ${outcome.value.position}`);
      }
    },
    close: () => {
      connection = "closed";
    },
  });

  let nextEdit = 1;

  const say: Tab["say"] = (kind, oldestOpenEdit = 1) => {
    const message = encodeClientMessage({ oldestOpenEdit, kind });

    if (!message.ok) {
      throw new Error(`the test made a wrong message: ${message.refusal.field}`);
    }

    seat.receive(message.bytes);
  };

  return {
    heard,
    savedAt,
    unreadUpTo,
    forgotten,
    blocks,
    marks,
    reason: () => reason,
    whyLater: () => whyLater,
    isDeaf: (is) => {
      isDeaf = is;
    },
    bytes: () => received,
    say,
    sayBytes: seat.receive,
    nextEdit: () => nextEdit,
    edit: ({ edit, oldestOpenEdit }) => {
      nextEdit = Math.max(nextEdit, edit.number + 1);
      say({ case: "edit", value: named(edit) }, oldestOpenEdit);
    },
    leaves: seat.leave,
    breaks: () => {
      isBroken = true;
    },
    connection: () => connection,
  };
}

let pages = 0;

/** The page of a tab: always the same for one client id, and a new one for a tab without any. */
export const pageOf = (clientId: string): Uint8Array =>
  Uint8Array.from(
    createHash("sha256")
      .update(clientId === "" ? `page ${(pages += 1)}` : `client ${clientId}`)
      .digest()
      .subarray(0, 16),
  );

type Arrival = { author?: string; position?: number; canvas?: string; page?: number };

async function arrives(
  world: World,
  clientId: string,
  { author = "ann", position = 0, canvas = "canvas", page }: Arrival,
): Promise<{ tab: Tab; requireWelcome: () => void }> {
  const tab = newTab(world, author, canvas);

  world.clients.set(clientId, nameOfSender(senderOf(author).sender));
  tab.say({
    case: "hello",
    value: {
      protocol: 6,
      clientId,
      historyId: position === 0 ? "" : "history",
      position,
      pass: "",
      page: page === undefined ? pageOf(clientId) : new Uint8Array(16).fill(page),
    },
  });
  await happens(() => tab.heard.length > 0);

  return {
    tab,
    requireWelcome: () => {
      if (tab.heard[0]?.startsWith(`welcome ${author} as ${clientId} at `) !== true) {
        throw new Error(`the first line does not welcome ${author} as ${clientId}`);
      }
    },
  };
}

/** A tab whose client id the server already gave out, so that a test can name it. */
export async function joined(world: World, clientId: string, how: Arrival = {}): Promise<Tab> {
  const { tab, requireWelcome } = await arrives(world, clientId, how);

  expect(tab.heard.join(", ")).toContain(`as ${clientId} at`);
  requireWelcome();

  return tab;
}

const longestWaitMs = 5000;
const uselessWakeMs = 2000;

async function happens(
  isDone: () => boolean | Promise<boolean>,
  limitMs = longestWaitMs,
): Promise<boolean> {
  const deadline = performance.now() + limitMs;

  do {
    await setImmediate();

    if (await isDone()) {
      return true;
    }
  } while (performance.now() < deadline);

  return false;
}

/** Waits for what must happen, and fails with its name when it does not. */
export async function eventually(
  what: string,
  isDone: () => boolean | Promise<boolean>,
  seen = (): string => "nothing happened",
): Promise<void> {
  if (!(await happens(isDone))) {
    expect(seen(), `waited for: ${what}`).toBe(what);
  }
}

/** Waits until a value is the wanted one, and fails with the value that is there. */
export async function becomes<Value>(
  read: () => Value | Promise<Value>,
  wanted: Value,
): Promise<void> {
  if (!(await happens(async () => isDeepStrictEqual(await read(), wanted)))) {
    expect(await read(), "waited for this value").toEqual(wanted);
  }
}

/** Lets time pass in small steps until it is so, also when nothing is planned on the clock of the room. */
export const passesUntil = ({ clock }: World, isDone: () => boolean): Promise<void> =>
  eventually("the end of a wait", () => {
    clock.pass(isDone() ? 0 : 100);

    return isDone();
  });

/** For the timer of the claims, which wakes each second. */
export async function passesMs({ clock }: World, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 1000) {
    await setImmediate();
    clock.pass(Math.min(left, 1000));
  }

  await setImmediate();
}

const wordsHeard = ({ heard }: Tab): string => `only heard: ${heard.join(", ")}`;

/** Waits for any line, or for the end of the connection. The test must check which one it was. */
export const reacts = (tab: Tab): Promise<void> =>
  eventually(
    "a line or the end of the connection",
    () => tab.heard.length > 0 || tab.connection() === "closed",
  );

function newPlan({ clock }: World): () => boolean {
  const start = performance.now();

  return () =>
    clock.hasNewWake() ||
    (clock.sleeping().length > 0 && performance.now() - start > uselessWakeMs);
}

async function hearsWhile(
  tab: Tab,
  line: string,
  step: () => void,
  limitMs?: number,
): Promise<void> {
  const isOver = await happens(() => {
    if (tab.heard.includes(line) || tab.connection() === "closed") {
      return true;
    }

    step();

    return false;
  }, limitMs);

  if (!isOver || !tab.heard.includes(line)) {
    const end = isOver ? "the connection ended before" : "waited for";

    expect(tab.heard.join(", "), `${end}: ${line}`).toContain(line);
    throw new Error(`nobody heard exactly "${line}"`);
  }
}

/** Waits for a line, and fails at once when the connection ends without it. */
export const hears = (tab: Tab, line: string, limitMs?: number): Promise<void> =>
  hearsWhile(tab, line, () => {}, limitMs);

/** The same, and lets time pass meanwhile. */
export function passUntil(world: World, tab: Tab, line: string, limitMs?: number): Promise<void> {
  let hasPlan = newPlan(world);

  return hearsWhile(
    tab,
    line,
    () => {
      if (hasPlan()) {
        world.clock.pass(patience.longestBetweenMs);
        hasPlan = newPlan(world);
      }
    },
    limitMs,
  );
}

export async function until(
  heard: ReadonlyArray<string>,
  line: string,
  limitMs?: number,
): Promise<void> {
  const isHeard = await happens(() => heard.includes(line), limitMs);

  expect(heard.join(", ")).toContain(line);

  if (!isHeard) {
    throw new Error(`nobody heard exactly "${line}"`);
  }
}

/**
 * Waits until the room is through with the last wake, so until it plans a new one. A wake that nobody
 * needed plans nothing. So after 2 seconds an older plan counts too, but without any plan this fails.
 */
export const pauses = (world: World, tab: Tab): Promise<void> =>
  eventually("a new planned wake", newPlan(world), () => wordsHeard(tab));

/** Goes from one planned wake to the next, until the time is over or the tab hears something new. */
export async function waits(world: World, tab: Tab, ms: number): Promise<void> {
  const before = tab.heard.length;
  const isNew = (): boolean => tab.heard.length > before;

  const wakeEnds = (): Promise<void> => {
    const hasPlan = newPlan(world);

    return eventually(
      "a new line or a new planned wake",
      () => isNew() || hasPlan(),
      () => wordsHeard(tab),
    );
  };

  let left = ms;

  await wakeEnds();

  while (left > 0 && !isNew()) {
    const step = Math.min(left, ...world.clock.sleeping());

    world.clock.pass(step);
    left -= step;
    await wakeEnds();
  }
}

/** For the client. A test of the room waits for an event, because a correct room may take more turns. */
export const settle = async (): Promise<void> => {
  for (let round = 0; round < 20; round += 1) {
    await setImmediate();
  }
};
