/** How long an app may take until it prints where its canvases are. A dev server can be slow at first. */
export const startMs = 30_000;

/** The 4,000 ports below stand for these. An app has room for 20 people. No system gives one of these ports to a program that asks for any. */
export const appPorts = { first: 22_000, last: 25_999, each: 20 };

/** A test waits so long for a canvas that another process has, and asks so often. A claim lasts 5 seconds. */
export const takeMs = 6000;
export const againMs = 5;
