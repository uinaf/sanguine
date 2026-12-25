/** Guesses until a save is built and measured (#80). */
export const limits = {
  nameBytes: 512,
  pathBytes: 200,
  files: 500,
  fileBytes: 10 * 1024 * 1024,
  revisionBytes: 50 * 1024 * 1024,
  entryBytes: 512 * 1024,
  revisionsBack: 20,
};

/**
 * `block`: a disk gives a file whole blocks. `runningBytes`: what one server may have on its way to
 * the disk. No other server sees it.
 *
 * What stays free is the largest of `freeBytes`, `freeShare` of the disk, and `editBytes` and
 * `runningBytes` for each server. In the worst order every other server lands its `runningBytes`
 * below that, so about `editBytes` and one `runningBytes` are left for edits. Up to 8 servers fit
 * in `freeBytes`. A host with more on one disk has to say so, and has to keep more space free.
 */
export const quota = {
  canvasBytes: 1024 * 1024 * 1024,
  block: 4096,
  runningBytes: 64 * 1024 * 1024,
  freeBytes: 1024 * 1024 * 1024,
  freeShare: 0.05,
  editBytes: 512 * 1024 * 1024,
  servers: 8,
};

/**
 * What the saves of one server may hold of their files at once, in whole blocks as in the quota. The
 * others wait in line, and after `waiting` of them a save hears `busy`. The largest save must fit.
 */
export const memory = { bytes: 64 * 1024 * 1024, waiting: 32 };

export const folder = { pageFiles: 1000, rememberedFolders: 10_000 };
