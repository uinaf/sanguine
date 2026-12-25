/** Guesses until a save is built and measured (#80). */
export const limits = {
  pathBytes: 200,
  files: 500,
  fileBytes: 10 * 1024 * 1024,
  revisionBytes: 50 * 1024 * 1024,
  entryBytes: 512 * 1024,
};

/**
 * `block`: a disk gives a file whole blocks. `freeBytes` and `freeShare`: the larger one stays free,
 * for the edits of each canvas. `runningBytes`: what one server may have on its way to the disk. No
 * other server sees it, so N servers can leave (N - 1) times as much less free: 17 on one small disk
 * could fill it.
 */
export const quota = {
  canvasBytes: 1024 * 1024 * 1024,
  block: 4096,
  freeBytes: 1024 * 1024 * 1024,
  freeShare: 0.05,
  runningBytes: 64 * 1024 * 1024,
};

export const folder = { pageFiles: 1000, rememberedFolders: 10_000 };
