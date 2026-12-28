/** How long a page has to answer that its connection ends. After that, the server just cuts it. */
export const goodbyeMs = 1000;

/** How long the file may still belong to a server that is just ending, and that says goodbye. */
export const busyMs = 2 * goodbyeMs;

/** How long the option `page` has to close. Everything of ours is closed before that. */
export const pageMs = 2000;

/** How long an agent has to end after Ctrl+C, with the answers to what it has sent. */
export const stopMs = 2000;

/** How long an agent waits for a server without space, before its run ends. */
export const noSpaceMs = 60_000;

const mebibyte = 1024 * 1024;

/**
 * The operator hears it when a tenth of the disk is left, but between these two numbers, and the server
 * looks so often. One person can save 32 KiB a second, and their agents the same. At that speed 1 GiB
 * lasts more than 4 hours, and 128 MiB less the reserve about 25 minutes.
 */
export const lowDisk = { most: 1024 * mebibyte, least: 128 * mebibyte, everyMs: 60_000 };

export const lowBelow = (diskBytes: number): number =>
  Math.max(lowDisk.least, Math.min(lowDisk.most, diskBytes / 10));

/** The name of a person or an agent is the author in each entry, and `proto/` allows no longer one. */
export const nameBytes = 64;

/** The task of an agent is the name of its runs, and `proto/` allows no longer one. */
export const taskBytes = 128;

/** While more than this waits for a connection, its question gets no `pong`: what waits is the answer. */
export const mostUnreadBytes = 1024;

/**
 * Agents of other programs. `open`: how many of their runs can be open at once, each with a connection
 * of its own to the room, which has 512. `quietMs`: a run without a call ends after this time. `closed`:
 * of how many ended runs the server still knows why they ended. `startMs` and `editMs`: how long a call
 * waits for the canvas, because the program that called gives up at some time too.
 */
export const outside = {
  ...{ suggestions: 128, suggestionBytes: 64 * 1024, reviewMs: 250 },
  ...{ open: 20, closed: 1000, quietMs: 30 * 60_000 },
  ...{ startMs: 10_000, editMs: 20_000, heldMs: 10_000, heldNodes: 8 },
  ...{ endMs: 30_000, endAttempts: 3, endRetryMs: 250 },
};

/**
 * One call of an outside agent. `runNodes`: how many nodes one run can read or make. Each takes about
 * 200 bytes until the run ends, so 20 full runs have 80 MB. `answerBytes` is about 16,000 tokens. One
 * node that is larger still goes out alone. `wordChars`: the longest name of a type, a field or a node.
 * `open`: calls at one time, so their bodies take 64 MB at most.
 */
export const call = {
  ...{ bodyBytes: 1024 * 1024, answerBytes: 64 * 1024, nodes: 200, changes: 200 },
  ...{ wordChars: 256, open: 64 },
  runNodes: 20_000,
};
