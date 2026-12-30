import {
  holdObjects as sharedHoldObjects,
  openEdits,
  stopPlaces,
} from "@sanguine.build/proto/protocol";

/**
 * `pingMs`: on a link of 40 ms that loses 1% of the packets, 95 of 100 edits had their answer within
 * 73 ms. An edit that lost its packet was then saved after about 160 ms, and without a ping after
 * about 290 ms. `trappedMs`: R3.
 * `quietMs`: after this time without a message, a page asks whether the server is still there. With no
 * word within `answerMs`, it dials again. So a page notices a dead connection within 25 s, and 200 quiet
 * pages send about 13 small messages a second.
 * `fullMs`: how long a page waits before it writes again what its device did not take.
 * `otherPersonMs`: a record of somebody else, on a device that cannot start a new one, asks again after
 * this time whether its person is back.
 */
export const patience = {
  ...{ answerMs: 10_000, longestPauseMs: 2000, coreTries: 5, pingMs: 80 },
  trappedMs: 60_000,
  /** After two stops at the same entry, pick a wait between adjacent values. Repeat the last pair. */
  loadAgainMs: [2000, 4000, 8000, 16_000, 32_000, 60_000],
  quietMs: 15_000,
  fullMs: 2000,
  otherPersonMs: 60_000,
};

/**
 * What a page has on its way without an answer. A stop and the undo of a run have places of their own,
 * so a person can end the work of an agent while 64 changes wait (W4). The room decides as many ahead
 * of a page that confirms nothing. `questions`: so many of the 64 can be questions about older edits, so
 * they never hold back new ones.
 */
export const places = { edits: openEdits, requests: stopPlaces, questions: 16 };

/** W9. Skip new drag places when a whole round is waiting. Ends and edits still go out. */
export const dragBufferBytes = 8 * 1024;

export const lookMs = 1000;

/**
 * Edits of one page that are not saved, also the refused ones. The device writes all of them again up
 * to four times for each new edit. With a full list, one write blocked Chromium for 3 ms, and for
 * 12 ms on a page slowed four times. With 2 MiB it was 13 and 59 ms, and a person who types feels that.
 *
 * One edit larger than `bytes` is taken when nothing else is there. So what a page
 * sends again after an outage is never more than the largest edit, 1 MiB. That fits into the half of `backlog` that the pages of a canvas share in
 * the room, so a room can take back what a page held during an outage.
 *
 * The work of a closed tab waits on the device until it fits, also what that tab has sent. Edits that
 * never reached the device count too, but not at that moment. So the list can become about twice as
 * long.
 */
export const unsaved = { edits: 500, bytes: 512 * 1024 };

/**
 * How a page asks the backend of the app for a pass. `turnMs`: how long it waits for the other tabs of
 * its origin before it asks beside them, so that one tab whose call hangs holds up nobody.
 * `tellMs`: how long a tab keeps its turn after a failure. A browser can give the turn to the next tab
 * before that one hears of the failure, and then it asks at once.
 * `answerMs`: after this time a call counts as failed, but its pass is still taken when it comes.
 * `warnedMs`: how long before the end of a pass the server wants a new one, or half of a shorter pass.
 */
export const asking = {
  ...{ turnMs: 2000, tellMs: 100, answerMs: 30_000, warnedMs: 60_000 },
  ...{ firstPauseMs: 1000, longestPauseMs: 60_000 },
};

/** A fraction of the time the server keeps a place. Leave time for the pass and the hello. */
export const returning = { from: 0.83, to: 0.88 };

/** How often a page renews what somebody has in the hand, once the last answer is there (H8). */
export const renewMs = 1000;

/** A grant that takes longer is worth nothing, because the hold is over by then (H8). */
export const answerMs = 4000;

/** More objects than the server gives to one connection (H1), so a page does not even ask. */
export const holdObjects = sharedHoldObjects;

/** The two clocks of a browser differ by less than this while the computer is awake. */
export const shortestSleepMs = 100;
