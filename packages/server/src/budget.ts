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
