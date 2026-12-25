/** Guesses until a save is built and measured (#80). */
export const limits = {
  pathBytes: 200,
  files: 500,
  fileBytes: 10 * 1024 * 1024,
  revisionBytes: 50 * 1024 * 1024,
  entryBytes: 512 * 1024,
};

/**
 * `smallestFile`: a small file also takes a block of the disk. `freeBytes` and `freeShare`: the
 * larger one stays free, for the edits of each canvas and for what two servers do not see of each
 * other.
 */
export const quota = {
  canvasBytes: 1024 * 1024 * 1024,
  smallestFile: 4096,
  freeBytes: 1024 * 1024 * 1024,
  freeShare: 0.05,
};

export const folder = { pageFiles: 1000, rememberedFolders: 10_000 };
