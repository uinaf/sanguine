/** `textLength` stands before the signature is checked, so a stranger cannot make that slow. */
export const limits = {
  textLength: 4096,
  secretBytes: 32,
  placeBytes: 512,
  idBytes: 64,
  nameBytes: 128,
};

/**
 * `longest` is also how long somebody keeps a permission that the team took away without telling the
 * server. `ahead`: how far the clock of the team's backend may be ahead of the server.
 * A pass from such a clock ends that much later for the server.
 */
export const seconds = { usual: 600, longest: 3600, ahead: 60 };
