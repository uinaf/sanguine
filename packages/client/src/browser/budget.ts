/** `reloadMs`: how long a reloaded page waits for the lock of the page before it. */
export const reloadMs = 1000;

/** The longest wait for the storage of the browser. After that, the page says that it keeps nothing. */
export const answerMs = 5000;

/** The longest wait for the last use of the same canvas to end. After that, the page can try again. */
export const closeMs = 5000;
