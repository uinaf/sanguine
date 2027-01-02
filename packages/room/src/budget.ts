import { seconds } from "@sanguine.build/access/inside";
import {
  holdObjects as sharedHoldObjects,
  openEdits as sharedOpenEdits,
  stopPlaces as sharedStopPlaces,
} from "@sanguine.build/proto/protocol";

/**
 * O2 and O9. `lastsMs` is the time of the journal, counted from the question. `everyMs`: the timer of a
 * server extends all its claims so often. While another server has the canvas, a room asks again after
 * `askMs`, and gives up after `openMs`, because an owner that is gone has lost its claim by then. A question on its
 * way at that time still gets its 5 seconds.
 * `flying`: when so many extensions have no answer, the timer waits with the next one.
 */
export const claims = {
  lastsMs: 5000,
  everyMs: 1000,
  askMs: 200,
  openMs: 6000,
  flying: 3,
  most: 1000,
};

/**
 * O3 and O7. A room that may not show anything says so after `tellAfterMs`, and then every `tellMs`. A page
 * hangs up after 10 s without a word about its edit. When its save and the claim lose the database
 * together, the room asks after 6.3 s at most. When the claim is extended after that, it can be too late.
 * A shorter pause is no news for anybody. After `leaveMs` the room sends its pages away.
 */
export const quiet = { tellAfterMs: 2000, tellMs: 5000, leaveMs: 30_000 };

/**
 * J10. So many rooms of one canvas that end with `restored` in this time are more than an operator who
 * corrects a restore. The alert comes again after the same time, while it goes on. Both are guesses.
 */
export const setbacks = { times: 3, withinMs: 60_000 };

export const patience = { answerMs: 5000, betweenMs: 100, longestBetweenMs: 5000 };

/**
 * One group for the core. An edit that is larger goes alone. The core keeps the memory of its heaviest
 * group for ever. On a canvas of 32 MiB, a group of 2 MiB that replaces long texts took 26 MiB more,
 * and one of 8 MiB took 128. The largest edit alone took 9, and the largest undo 4.
 *
 * These numbers do not bound what a group makes the core open and store, because a small delete stores
 * a whole object. The core bounds that itself, and ends the group early. The next group then has at most
 * `growth` times as many edits as the core took, because the room sends the others again.
 *
 * Refusals of several groups wait for one question about the claim, but the room begins no further group
 * after `roundMs`. A page hangs up after 10 seconds without a word.
 */
export const limits = {
  proposals: 256,
  items: 32_000,
  bytes: 2 * 1024 * 1024,
  growth: 4,
  roundMs: 1000,
};

/** S17. After this, every pass from before the call has ended, also one from a clock that is ahead. */
export const out = { keptMs: (seconds.longest + seconds.ahead) * 1000 };

export const maxEntries = 10_000;

/**
 * 0.5 s on a link of 1 Mbit/s, where a client leaves after 10 s without a whole message. The core
 * also loads pieces of this size, and never gives the memory of its largest message back.
 */
export const maxEntriesBytes = 64 * 1024;

/** The most that a core may take after it loaded 10,000 objects and 10,000 entries. */
export const loadedCoreBytes = 12 * 1024 * 1024;

/** More than the core gets with each edit: the longest name of an author and what is around it. */
export const proposalBytes = 256;

/**
 * The number of an edit is less than this above the oldest open one of its client. The core keeps the
 * answer to each saved edit from there on, so this is also how many answers one client can make it
 * keep. Our page has at most about 1,000 open changes, after it took over the work of a closed tab.
 * Its starts, ends and undos of runs have no limit. A client that goes further loses its connection,
 * and gets further each time, as fast as `rate` lets its author save.
 */
export const openNumbers = 2000;

/** How long the room answers no new edit of a client whose edit stopped a core (R3). */
export const blockedMs = 60_000;

/** An edit that the core gives back wrongly counts for this long. */
export const heldMs = 60_000;

/**
 * So many people with such an edit mean that the server is broken. Not so many clients, because one
 * person can open many tabs, and would then close the canvas for everybody.
 */
export const heldPeople = 3;

/**
 * How many edits that trapped, clients that wait, edits to decide alone and edits that are held a
 * canvas remembers. All together take less than 1 MB. An edit that is forgotten can stop the room
 * again, and a client that is forgotten waits no longer.
 */
export const maxTraps = 1000;

/** What a room may hold. A host with less memory can give smaller numbers. */
export type Memory = {
  /** As many more may wait for their welcome. */
  readonly connections: number;
  /**
   * Edits and refusals without an answer, for example while the database is away. Each client has a
   * small place of `placeBytes`. What does not fit there goes into `sharedBytes`, which all share. So
   * nobody's small edits wait for the large ones of others.
   */
  readonly placeBytes: number;
  readonly sharedBytes: number;
  /** Encoded pieces for the readers that are behind, and as much again for older entries from the journal. */
  readonly keptPieceBytes: number;
  /**
   * The newest entries of the log, with `eachEntryBytes` for each. The room reads older ones from the
   * journal. One batch, or one page of the log while it opens, comes on top.
   */
  readonly keptLogBytes: number;
  /** How many objects of one client can move at the same time. The others jump when they are dropped. */
  readonly dragObjects: number;
};

/** The backlog is 32 MiB, half of it in places. */
export const usualMemory: Memory = {
  ...{ connections: 512, placeBytes: 32 * 1024, sharedBytes: 16 * 1024 * 1024 },
  keptPieceBytes: 8 * 1024 * 1024,
  keptLogBytes: 32 * 1024 * 1024,
  dragObjects: 100,
};

/** How much log a canvas can have since its newest checked snapshot. */
export type LongestLog = { readonly entries: number; readonly bytes: number };

/**
 * Above it, edits wait for the next checked snapshot, so that the canvas opens again. In Node, three starts
 * of three opened 2,000,000 entries of 129 bytes, in 12 s without the wait for the claim. This is half of it.
 */
export const usualLongest: LongestLog = { entries: 1_000_000, bytes: 128 * 1024 * 1024 };

/**
 * What an entry in memory counts beside its own bytes. In Node, 1,000,000 entries of 122 bytes took 329
 * bytes for each, their own bytes among them. The journal charges a page the same for each row (#618).
 */
export const eachEntryBytes = 210;

/** What each edit in the backlog counts beside its message. */
export const eachBytes = 1536;

/** An edit of 1 MiB must fit, with what is around it. */
export const leastSharedBytes = 1024 * 1024 + 4096 + eachBytes;

/**
 * What the room reads of one connection before all others have their turn. In the trial for #42, one
 * client with 1,000 edits on their way then made less than 1% of the edits of the others late, and 86%
 * without turns. Nobody has tried another number.
 */
export const turnBytes = 16 * 1024;

/**
 * What one author may save. `bytes` a second: in the trial for #42, 250 small edits a second of one
 * more client made 0.4% of the edits of the others late, and 1,000 made 25% late. An agent of the crowd
 * needs about 5 KiB. `saved` is what somebody who saves less may use at once. Nobody measured that.
 *
 * `waitingBytes` for each author takes a minute to save, and leaves room in `backlog` for the large
 * edits of the others. `tellMs` is half of the time after which a client hangs up. A room without space
 * uses it, too.
 */
export const rate = {
  ...{ bytes: 32 * 1024, saved: 256 * 1024 },
  ...{ waitingBytes: 2 * 1024 * 1024, tellMs: 5000 },
};

/**
 * How long the room keeps a hold after its page asked or renewed it. The page renews it every second
 * (H8), and stops believing in it `clockMarginMs` earlier (H6).
 */
export const holdMs = 4000;

/**
 * H5 and H6. How far two clocks that never go back may drift apart during a claim or a hold. It is a
 * guess, and #45 measures it. A host that compares the time of day of two machines needs more.
 */
export const clockMarginMs = 250;

/**
 * A released hold can wait for its last edits. Nobody knows how long, so an agent hears at least this,
 * which is as long as the page of a person takes until it renews.
 */
export const releasedMs = 1000;

/**
 * What one connection may hold or ask for at the same time, also with what it released and what still
 * waits for its last edits. It is as many as it can drag.
 */
export const holdObjects = sharedHoldObjects;

/** What everybody on a canvas may hold together. The core takes no longer list. */
export const mostHeldObjects = 10_000;

/** So many held objects a refusal names. */
export const toldHolds = 8;

/** How often the newest place of each dragged object goes out. In the trial for #40 it was the same. */
export const dragsMs = 60;

/**
 * What all clients together may send to each reader in one round. A drag counts as `leastMessageBytes`
 * or more, so this is at most 32 messages. One message can move a group.
 */
export const dragBytes = 8 * 1024;

/**
 * The same for all readers together, and with more than 112 readers it is the smaller one. For 270
 * readers this is 13 small messages per reader, or 3,500 messages and about 20 ms of work. The shared
 * drawing editor sends up to 32 marks in one message.
 */
export const dragRoomBytes = 896 * 1024;

/** What may be on its way to the readers of one room. A host with less memory can give smaller numbers. */
export type Windows = {
  /**
   * For one reader without a confirmation, so what the server holds for one that reads nothing. On a
   * round trip of 40 ms, 32 KiB let 800 KB/s through. #9 needs a smaller one.
   */
  readonly bytes: number;
  /**
   * For a page that opens the canvas, until it has the whole log. 10,000 objects are 1.4 MB. On a round
   * trip of 40 ms they took 1.7 s with 32 KiB, and 0.13 s with 1 MiB and with no window at all.
   */
  readonly openingBytes: number;
  /** So many pages have the larger one at once. The others open with the usual one until one is free. */
  readonly openingPlaces: number;
};

/** With 512 connections this is 32 MiB, half of it for pages that open. */
export const usualWindows: Windows = {
  ...{ bytes: 32 * 1024, openingBytes: 1024 * 1024, openingPlaces: 16 },
};

/**
 * For one canvas in a process with 128 MB, which are 122 MiB. `test/small-host.test.ts` has the sum. The
 * 320 connections are the 270 of the finish line (#1), and places for pages that come back while their
 * old connection still counts. The core is measured after each step, so one group can still take more
 * (#128). Places of drags take what edits leave free, and what stays of a drag that was shown takes up to
 * 272 bytes in Node. The sum counts that for pages that are connected. One that left keeps it until its
 * drop has an answer.
 *
 * `limitBytes` and `dragObjects` rise only when a full canvas has held with agents and a check of a
 * snapshot in the same 128 MB (#41).
 */
export const smallHost = {
  windows: { bytes: 32 * 1024, openingBytes: 1024 * 1024, openingPlaces: 4 },
  memory: {
    ...{ connections: 320, placeBytes: 16 * 1024, sharedBytes: 4 * 1024 * 1024 },
    keptPieceBytes: 2 * 1024 * 1024,
    keptLogBytes: 4 * 1024 * 1024,
    dragObjects: 32,
  },
  /** A log of 1,000,000 entries opened with one page and nobody at work, and the memory was almost full. */
  longestLog: { entries: 200_000, bytes: 32 * 1024 * 1024 },
  /** For `openCore`. */
  coreBytes: 64 * 1024 * 1024,
  /** How large the canvas may get. Nothing reads it yet: #128 builds the refusals. */
  limitBytes: 10 * 1024 * 1024,
} as const satisfies {
  windows: Windows;
  memory: Memory;
  longestLog: LongestLog;
  coreBytes: number;
  limitBytes: number;
};

/**
 * What a message counts at least. While it waits in the socket, `ws` holds about 400 bytes more than the
 * message has. So the smallest ones that fit into a window take 58 KB.
 */
export const leastMessageBytes = 256;

/** Entries that go together, and the bytes of one part of a larger entry, as `EntryPart` allows. */
export const pieceBytes = 8 * 1024;

/**
 * When a mark goes out. One must always be on its way before a piece no longer fits, so this and a piece
 * with its frame stay below the window. So does this with a round of drags, or drags stop now and then.
 */
export const markEach = { bytes: 12 * 1024, answers: 32 };

/** A round of drags: its places, the end of some, and the frames. */
export const roundBytes = dragBytes + 4 * leastMessageBytes;

/** A round goes out only when a piece of an entry still fits behind it, so no edit waits for a drag. */
export const roundNeedsBytes = roundBytes + pieceBytes + leastMessageBytes;

/** In a smaller window, a round of drags would wait for ever behind messages that have no mark yet. */
export const leastWindowBytes = markEach.bytes + roundNeedsBytes;

/** A page that sends no mark back for this long is gone. The client waits as long for a message. */
export const silenceMs = 10_000;

/**
 * What a page may send while its room still opens. It is one message, its hello, and that has a pass of
 * at most 4 KiB and less than 200 bytes beside it. The rest is for the fields of a newer page. For 512
 * connections this is 4 MiB.
 */
export const helloBytes = 8 * 1024;

/** How many edits of one connection the room decides before their answers are confirmed. */
export const openEdits = sharedOpenEdits;

/**
 * A canvas that nobody uses for this long leaves the memory. It is longer than a reload or a short
 * outage of a team, so these do not load the canvas again. The number is a guess.
 */
export const unusedMs = 60_000;

/** As many more for a Stop, as the page has for it. So it never waits for a confirmation (W4). */
export const stopPlaces = sharedStopPlaces;

/**
 * How long an opening waits for one answer of the journal. A slow one is better than none, and then the
 * pages come again.
 */
export const openingAnswerMs = 30_000;

/** Only a read failure in the latter half of the wait can explain an opening timeout. */
export const openingFailureAfterMs = openingAnswerMs / 2;

/**
 * How long a page waits for the list of client ids, for all its questions together. It hangs up by itself
 * after 10 s without a message.
 */
export const joinAnswerMs = 5000;

/** How often a snapshot may go away while a canvas opens from it. */
export const openingTries = 5;

/**
 * Connections without a good pass, of the whole server: anybody can invent names of canvases. With the
 * longest hello of each, this is 8 MiB. A page has its pass before it connects, so it needs no longer.
 */
export const strangers = { most: 1024, helloMs: 5000 };

/**
 * How the room looks for an edit in the log (E3). `kept`: the names of so many of its own newest entries,
 * about 1 MB. An edit that a page made before the oldest of them asks the journal. `asked`: so many go in
 * one question. After a kill, 270 pages with 64 edits each need 18 of them.
 */
export const looks = { kept: 4096, asked: 1000 };

/**
 * Snapshots of the canvas (P1, P2). Nobody has measured another number yet.
 *
 * - `leastBytes`: how much the log must grow before the first one, and between two.
 * - `partBytes`: the most that one part has. The journal knows only how many there are.
 * - `groups`: so many groups of edits pass before one step has its turn between two of them.
 * - `takeMs`: a journal needs less for all parts. Meanwhile the core keeps the old form of what changes.
 * - `checkMs`: how long a check has the place of all other canvases of the server.
 * - `pauseMs`: the wait after a failure. It doubles each time, up to `longestPauseMs`.
 */
export const snapshots = {
  ...{ leastBytes: 1024 * 1024, partBytes: 256 * 1024, groups: 2 },
  ...{ takeMs: 60_000, checkMs: 600_000 },
  ...{ pauseMs: 60_000, longestPauseMs: 3_600_000 },
};

/**
 * J12. Each page gets its own tries, including stale replies from a replica. The pause stops growing after
 * `longestPause` tries, so that a removal hears within its claim lifetime when the journal is back (S9).
 */
export const accessLookup = { tries: 3, answerMs: 1000, longestPause: 4 };
