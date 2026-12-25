export const patience = { answerMs: 5000, betweenMs: 100, longestBetweenMs: 5000 };

/**
 * One group for the core. Each edit fits alone. To read a group, the core needs less than 56 MiB: the
 * heaviest one that we could make took 41 MiB. Three undos of the largest kind took 7 MiB.
 */
export const limits = { proposals: 256, items: 32_000, bytes: 8 * 1024 * 1024 };

export const maxEntries = 10_000;

/**
 * 0.5 s on a link of 1 Mbit/s, where a client leaves after 10 s without a whole message. The core
 * also loads pieces of this size, and never gives the memory of its largest message back.
 */
export const maxEntriesBytes = 64 * 1024;

/** The most that a core may take after it loaded 10,000 objects and 10,000 entries. */
export const loadedCoreBytes = 16 * 1024 * 1024;

/** More than the core gets with each edit: the longest name of an author and what is around it. */
export const proposalBytes = 256;

/**
 * The number of an edit is less than this above the oldest open one of its client. The core keeps the
 * answer to each saved edit from there on, so this is also how many answers one client can make it
 * keep. Our page has at most about 1,000 open edits, after it took over the work of a closed tab. A
 * client that goes further loses its connection.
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

/**
 * What a room keeps of edits and refusals without an answer, for example while the database is away:
 * at most 32 MiB. Half of it is one small place for each client. What does not fit there goes into
 * the half that all share. So nobody's small edits wait for the large ones of others, and an edit of
 * 1 MiB still fits. Each edit counts with its message and `eachBytes` around it.
 */
export const backlog = {
  sharedBytes: 16 * 1024 * 1024,
  ...{ places: 512, placeBytes: 32 * 1024 },
  eachBytes: 1536,
};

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
 * edits of the others. `tellMs` is half of the time after which a client hangs up.
 */
export const rate = {
  ...{ bytes: 32 * 1024, saved: 256 * 1024 },
  ...{ waitingBytes: 2 * 1024 * 1024, tellMs: 5000 },
};

/** How often the newest place of each dragged object goes out. In the trial for #40 it was the same. */
export const dragsMs = 60;

/**
 * What one client may send to each reader in one round, on a link 2.2 Mbit/s. A drag of two fields
 * takes about 150 bytes, so this is 100 objects.
 */
export const dragBytes = 16 * 1024;

/**
 * The same for all readers together, and with more than 32 readers it is the smaller one. An honest
 * page drags one object, which is 40 KiB for 270 readers. This is 13 times that, or 3,500 messages and
 * about 20 ms of work. A larger group still moves, but not in each round. #89 decides how it should.
 * One end goes out in each round also when it is larger than the share of a reader, or a drag could stay
 * on their screens for ever. The largest end has 283 bytes, so that needs more than 1,800 readers.
 */
export const dragRoomBytes = 512 * 1024;

/**
 * What a drag or its end counts at least. A smaller one takes the room as much time, and without this
 * one client could send 13,000 of them in a round.
 */
export const dragLeastBytes = 150;

/** How many objects of one client can move at the same time. The others jump when they are dropped. */
export const dragObjects = 100;
