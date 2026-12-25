/** How long an app may take until it prints where its canvases are. A dev server can be slow at first. */
export const startMs = 30_000;

/** The ports of the apps. No system gives one of them to a program that asks for any. */
export const appPorts = { first: 22_000, last: 23_999 };
