import type { SavedStories } from "../case.ts";

/** The shortest story for each missing guard. */
export const filesStories: SavedStories = {
  "a file on the list that never arrived": {
    promise: "an entry is nowhere",
    story: [
      "the object sends file 1 with entries 1 to 1",
      "the object puts file 1 on the list",
    ],
  },
  "entries go before the list has the file": {
    promise: "an entry is nowhere",
    story: [
      "the object sends file 1 with entries 1 to 1",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the object deletes entry 1",
    ],
  },
  "entries go by what the object remembers": {
    promise: "an entry is nowhere",
    story: [
      "the object sends file 1 with entries 1 to 2",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the object puts file 1 on the list",
      "the object deletes entry 1",
      "the operator goes back to entry 1",
      "an entry is stored",
      "the object deletes entry 2",
    ],
  },
  "a file from before the restore": {
    promise: "an entry is not the one that was stored",
    story: [
      "the object sends file 1 with entries 1 to 2",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the operator goes back to entry 1",
      "an entry is stored",
      "the object puts file 1 on the list",
    ],
  },
  "a name that is used twice": {
    promise: "an entry is nowhere",
    story: [
      "the object sends the file from 1 with entries 1 to 1",
      "the object starts again",
      "the object sends the file from 1 with entries 1 to 2",
      "the store gets the file from 1 of the object",
      "the object hears that the store has the file from 1",
      "the object puts the file from 1 on the list",
      "the store gets the file from 1 late, with entries from 1",
    ],
  },
  "a file goes while its move is open": {
    promise: "an entry is nowhere",
    story: [
      "the object sends file 1 with entries 1 to 1",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the object sees that nobody names file 1",
      "the object puts file 1 on the list",
      "the object deletes file 1",
    ],
  },
  "a file goes, and an older backup names it": {
    promise: "an entry is nowhere",
    story: [
      "the object sends file 1 with entries 1 to 1",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the object puts file 1 on the list",
      "a backup is made",
      "the start of the log moves past file 1",
      "the object sees that nobody names file 1",
      "the object deletes file 1",
      "the backup comes back",
    ],
  },
  "an old instance clears away": {
    promise: "an entry is nowhere",
    story: [
      "a new instance starts beside the object",
      "the object sends file 1 with entries 1 to 1",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the object puts file 1 on the list",
      "the old instance sees that nobody names file 1",
      "the old instance deletes file 1",
    ],
  },
  "the list stays when the operator goes back": {
    promise: "an entry is not the one that was stored",
    story: [
      "the object sends file 1 with entries 1 to 2",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the object puts file 1 on the list",
      "the operator goes back to entry 1",
      "an entry is stored",
    ],
  },
  "a backup comes back with its old history": {
    promise: "a reader gets an entry of another history",
    story: [
      "a backup is made",
      "the backup comes back",
      "an entry is stored",
      "the reader gets entry 1",
      "the reader gets entry 2",
      "the reader gets entry 3",
    ],
  },
  "a missing file is a hole": {
    promise: "a reader finds a hole",
    story: [
      "the object sends file 1 with entries 1 to 1",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the object puts file 1 on the list",
      "the object sends the reader to file 1",
      "the start of the log moves past file 1",
      "the object sees that nobody names file 1",
      "the object deletes file 1",
      "the reader does not find file 1",
    ],
  },
  "a look at the list, and then at the entries": {
    promise: "a reader finds a hole",
    story: [
      "the object sends file 1 with entries 1 to 1",
      "the store gets file 1 of the object",
      "the object hears that the store has file 1",
      "the list does not have entry 1",
      "the object puts file 1 on the list",
      "the object deletes entry 1",
      "the reader does not find entry 1",
    ],
  },
};
