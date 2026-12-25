/** How long a page has to answer that its connection ends. After that, the server just cuts it. */
export const goodbyeMs = 1000;

/** How long the file may still belong to a server that is just ending, and that says goodbye. */
export const busyMs = 2 * goodbyeMs;

/** How long the option `page` has to close. Everything of ours is closed before that. */
export const pageMs = 2000;
