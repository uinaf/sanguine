/**
 * `pingMs`: on a link of 40 ms that loses 1% of the packets, 95 of 100 edits had their answer within
 * 73 ms. An edit that lost its packet was then saved after about 160 ms, and without a ping after
 * about 290 ms. `trappedMs`: R3.
 */
export const patience = {
  ...{ answerMs: 10_000, longestPauseMs: 2000, coreTries: 5, pingMs: 80 },
  trappedMs: 60_000,
};

export const lookMs = 1000;
