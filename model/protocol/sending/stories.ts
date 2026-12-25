import type { SavedStories } from "../case.ts";

/** Shortest stories that break a promise. */
export const sendingStories: SavedStories = {
  "no limit": {
    promise: "more edits are on their way than there are places",
    story: ["click 1: change", "click 2: change", "click 3: change", "the page connects"],
  },
  "a stop keeps its turn": {
    promise: "a stop waits although it has a place",
    story: [
      "click 1: change",
      "click 2: change",
      "click 3: change",
      "click 4: stop",
      "the page connects",
    ],
  },
  "a stop waits for a place": {
    promise: "a stop waits although it has a place",
    story: [
      "click 1: change",
      "click 2: change",
      "click 3: change",
      "the page connects",
      "click 4: stop",
    ],
  },
  "`finished` overtakes changes": {
    promise: "the server refuses a change after the own end of the agent",
    story: [
      "click 1: change",
      "click 2: change",
      "click 3: change",
      "click 4: finished",
      "the page connects",
      "the server decides edit 4",
      "the server decides edit 1",
    ],
  },
  "an undo overtakes changes": {
    promise: "an undo is stored before an earlier edit",
    story: [
      "click 1: change",
      "click 2: change",
      "click 3: change",
      "click 4: undo",
      "the page connects",
      "the server decides edit 4",
    ],
  },
  "only an answer frees a place": {
    promise: "something that is done still has a place",
    story: [
      "click 1: undo",
      "the page connects",
      "somebody else undoes the run",
      "the page hears that somebody undid the run",
    ],
  },
};
