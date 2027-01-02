import { presenceLimits } from "@sanguine.build/client/drawing";
import { placeKeptMs } from "../src/drawing/limits.ts";

/**
 * `heldMs` starts when the entrance notices a lost connection. It includes the time to get a new
 * pass and open the socket. A place that waits still counts as taken.
 */
export const seats = { most: 16, eachProfile: 8, heldMs: placeKeptMs };

/**
 * Who comes when all places are taken watches, with the cursors of the others, and gets the next free
 * place. `everyMs`: how often a cursor moves for them. With 16 people who all draw and 50 who watch, more
 * would fill the one processor of the entrance.
 */
export const watchers = { most: 50, everyMs: 100 };

/** Connections without a good pass yet. They have no place. Pages that return have room besides these. */
export const lobby = { most: 16, eachProfile: 8 };

/**
 * `seconds`: how long the profile of a browser lasts after its last visit. `listed`: how many of the
 * latest the owner sees besides everybody who is here.
 */
export const profiles = { seconds: 30 * 24 * 60 * 60, listed: 200 };

export const passSeconds = { most: 600 };

/** `queued`: what may wait for a page that reads too slowly. One entry can have 4 MiB. */
export const sockets = { helloMs: 5000, answerMs: 10_000, queuedBytes: 6 * 1024 * 1024 };

/** How long the owner waits for the drawing to store a removal. After a start it can take 6 seconds. */
export const removalAnswerMs = 10_000;

/** How long the owner waits for a page or a change of marks. The Worker loads the whole drawing for it. */
export const ownerAnswerMs = 10_000;

/** A message with a pass is never larger. */
export const passMessageBytes = 8 * 1024;

/**
 * Allow two stale windows of buffered input after a stall, including obsolete packets before
 * the live ones. Longer floods reconnect. Each tab regains one packet per relay interval.
 * `goneMs`: how long somebody still counts after leaving, so a reload or a new stream changes nothing.
 */
export const presence = {
  bytes: presenceLimits.maxBytes,
  everyMs: Math.ceil(presenceLimits.sampleMs / 2),
  burst: Math.ceil((2 * presenceLimits.staleMs) / presenceLimits.sampleMs),
  staleMs: presenceLimits.staleMs,
  goneMs: 2000,
};

/** `againMs`: how soon an unknown key may ask for the list again. */
export const accessKeys = { keptMs: 300_000, againMs: 30_000, answerMs: 5000 };

export const assertion = { length: 8192, aheadSeconds: 60 };

/**
 * `most`: agents at one time. Each has its own copy of the drawing in the memory of the entrance.
 * `atOnce` and `nextMs`: how many the whole canvas can add in one go, and how soon one more. That makes
 * about 100 in an hour, and nobody can use them up for the others for longer than `nextMs`.
 * `pictures`: what one draws before it leaves. `strokes` and `tokens` are for one picture. `penSpeed`:
 * sides of its square in a second. `answerMs`: for one whole picture. `flyMs`: its way to the first place. `aloneMs`: how long it goes on without anybody, which a reload needs.
 * `startMs`: how long it waits for the drawing to open. `stayMs`: when it leaves in any case. `lastSaveMs`: how long it waits for its last strokes.
 */
export const artists = {
  ...{
    most: 4,
    atOnce: 8,
    nextMs: 36_000,
    pictures: 3,
    strokes: 24,
    tokens: 2000,
    answerMs: 12_000,
    unsaved: 8,
  },
  ...{ startMs: 15_000, aloneMs: 5000, stayMs: 180_000, lastSaveMs: 5000 },
  ...{
    penSpeed: 2.2,
    leastStrokeMs: 120,
    mostStrokeMs: 1600,
    flyMs: 250,
    leastMoveMs: 60,
    mostMoveMs: 280,
  },
  ...{ url: "https://ollama.com/v1/chat/completions", model: "glm-5.4" },
};

/**
 * Agents from outside, which also keep the limits of `artists`. `codeMs`: how long a code works. `idleMs`: when an agent leaves that gets no new strokes.
 */
export const ownAgents = {
  ...{ codeMs: 300_000, idleMs: 60_000 },
  ...{ messageBytes: 32 * 1024, lineLength: 800, nameLength: 64 },
};
