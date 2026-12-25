import type { SavedStories } from "../case.ts";

/** Shortest stories that break a promise. */
export const readersStories: SavedStories = {
  "no window": {
    promise: "more than the window is on its way to an honest reader",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "the page connects",
      "the server sends part 1 of entry 1",
      "the server sends part 1 of entry 2",
      "the server sends part 2 of entry 2",
    ],
  },
  "a page guesses a mark": {
    promise: "the server holds more than the window for one reader",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "the page connects",
      "the server sends part 1 of entry 1",
      "the server sends part 1 of entry 2",
      "the page guesses the next mark",
      "the server hears the mark at 3",
      "the server sends part 2 of entry 2",
      "the server sends part 3 of entry 2",
    ],
  },
  "two tabs have the same marks": {
    promise: "the server holds more than the window for one reader",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "the page connects",
      "the server sends part 1 of entry 1",
      "the server sends part 1 of entry 2",
      "the page takes a mark from another tab",
      "the server hears the mark at 3",
      "the server sends part 2 of entry 2",
      "the server sends part 3 of entry 2",
    ],
  },
  "`saved` waits behind a large entry": {
    promise: "a part goes out while `saved` waits",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "entry 3 is stored",
      "the page connects",
      "the server sends part 1 of entry 1",
    ],
  },
  "a refusal goes at once": {
    promise: "a page hears `refused` before it has the reason",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "the page connects",
      "the server says `refused`",
      "the page reads `refused`",
    ],
  },
  "the right counts for all parts": {
    promise: "a removed person gets a part of an entry",
    story: [
      "entry 1 is stored",
      "the person is removed",
      "the page connects",
      "the server sends part 1 of entry 1",
    ],
  },
  "a page goes on in the middle": {
    promise: "a page hears `refused` before it has the reason",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "the page connects",
      "the server sends part 1 of entry 1",
      "the server sends part 1 of entry 2",
      "the page reads part 1 of entry 1",
      "the page reads part 1 of entry 2",
      "the connection is lost",
      "the page connects",
      "the server says `refused`",
      "the page reads `refused`",
    ],
  },
  "a mark comes too late for its window": {
    promise: "somebody waits for ever",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "entry 3 is stored",
      "the page connects",
      "the server says `saved`",
      "the server sends part 1 of entry 1",
      "the server sends part 1 of entry 2",
      "the page reads `saved`",
      "the page reads part 1 of entry 1",
      "the page reads part 1 of entry 2",
    ],
  },
  "a part of more than half a window": {
    promise: "somebody waits for ever",
    story: [
      "entry 1 is stored",
      "entry 2 is stored",
      "entry 3 is stored",
      "the page connects",
      "the server says `saved`",
      "the server sends part 1 of entry 1",
      "the page reads `saved`",
      "the page reads part 1 of entry 1",
    ],
  },
};
