/** Guesses until a save is built and measured (#80). */
export const limits = {
  pathBytes: 200,
  files: 500,
  fileBytes: 10 * 1024 * 1024,
  revisionBytes: 50 * 1024 * 1024,
  entryBytes: 512 * 1024,
};
