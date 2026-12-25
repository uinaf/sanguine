/**
 * `pingMs`: on a link of 40 ms, 19 of 20 edits have their answer by then. A lost edit is saved after
 * about 160 ms, where TCP alone needs more than 250 ms.
 */
export const patience = { answerMs: 10_000, longestPauseMs: 2000, coreTries: 5, pingMs: 80 };

export const lookMs = 1000;
