/**
<<<<<<< HEAD
 * `pingMs`: on a link of 40 ms, 19 of 20 edits have their answer by then. A lost edit is saved after
 * about 160 ms, where TCP alone needs more than 250 ms.
 * `trappedMs`: R3.
=======
 * `pingMs`: on a link of 40 ms that loses 1% of the packets, 95 of 100 edits had their answer after
 * 73 ms. An edit that lost its packet was then saved after about 160 ms, and without a ping after
 * about 290 ms.
>>>>>>> origin/lane/42-ping
 */
export const patience = {
  ...{ answerMs: 10_000, longestPauseMs: 2000, coreTries: 5, pingMs: 80 },
  trappedMs: 60_000,
};

export const lookMs = 1000;
