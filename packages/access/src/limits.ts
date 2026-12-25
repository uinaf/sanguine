/** `textLength` stands before the signature is checked, so a stranger cannot make that slow. */
export const limits = {
  textLength: 4096,
  secretBytes: 32,
  placeBytes: 512,
  idBytes: 64,
  nameBytes: 128,
  /** The longest history, with each character escaped, and a position. */
  answerBytes: 4096,
};

/**
 * `longest` is also how long somebody keeps a permission that the team took away without telling the
 * server. `ahead`: how far the clock of the team's backend may be ahead of the server.
 * A pass from such a clock ends that much later for the server.
 * `question`: how long the backend of the team can use one signed question.
 */
export const seconds = { usual: 600, longest: 3600, ahead: 60, question: 60 };

/** How long the backend of the team waits for the server of a canvas, which may have to open it. */
export const waits = { answerMs: 10_000 };

/**
 * `askBefore`: how long before its end the page is asked for a new pass, or half of a shorter pass.
 * `tellAgain`: how long the operator does not hear again that passes are refused for the same reason,
 * because a stranger can send any number of them.
 */
export const renewal = { askBefore: 60, tellAgain: 60 };
