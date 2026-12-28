import type { SavedStories } from "../case.ts";

/** The shortest story for each missing guard. */
export const removalStories: SavedStories = {
  "a connection ends without the truth": {
    promise: "a person is sent away, and does not hear that the edit was saved",
    story: [
      "the edit of Ben reaches A",
      "the journal stores the edit of Ben from A",
      "the call of the app reaches A",
      "A hears that the edit of Ben is stored",
      "A sends the removal",
      "the journal stores the removal from A",
      "A hears that the removal is stored",
    ],
  },
  "a crash, and then no answer under the old pass": {
    promise: "a person is sent away, and does not hear that the edit was saved",
    story: [
      "the edit of Ben reaches A",
      "the journal stores the edit of Ben from A",
      "A opens the canvas again",
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "A sends Ben away with the old pass",
    ],
  },
  "a removal refuses the open edit": {
    promise: "an edit of a removed person is refused",
    story: [
      "the edit of Ben reaches A",
      "A opens the canvas again",
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "A sends Ben away with the old pass",
    ],
  },
  "a removal returns while an older server still sends": {
    promise: "somebody hears something with an older pass after the removal returned",
    story: [
      "B takes the canvas",
      "the call of the app reaches B",
      "B sends the removal",
      "the journal stores the removal from B",
      "B opens the canvas again",
      "the call of the app reaches B, and the removal is stored already",
    ],
  },
  "an agent of a removed person stays": {
    promise: "somebody hears something with an older pass after the removal returned",
    story: [
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A hears that the removal is stored",
      "A answers: removed",
    ],
  },
  "an agent saves after the removal": {
    promise: "an edit is stored under a pass that is over",
    story: [
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "the agent comes to A with the old pass",
      "the edit of the agent reaches A",
      "the journal stores the edit of the agent from A",
    ],
  },
  "the end of the run is an entry of its own": {
    promise: "a removal has returned, and a run of the person is still open",
    story: [
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "the call of the app reaches A, and the removal is stored already",
    ],
  },
  "fewer permissions end the run": {
    promise: "a run ends although the person only got other permissions",
    story: [
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
    ],
  },
  "a read-only room treats fewer permissions as removal": {
    promise: "a reduction that cannot be stored shuts somebody out",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "the call of the app reaches A: not removed yet, but out here",
    ],
  },
  "a removal after an entry that traps is not seen": {
    promise: "somebody hears something with an older pass after the removal returned",
    story: [
      "the call of the app reaches A",
      "a change of Ann is stored",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "Ben comes to A with the old pass",
      "the call of the app reaches A, and the removal is stored already",
    ],
  },
  "a removal that traps is not seen": {
    promise: "somebody hears something with an older pass after the removal returned",
    story: [
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "Ben comes to A with the old pass",
      "the call of the app reaches A, and the removal is stored already",
    ],
  },
  "a removal that nobody can read is not feared": {
    promise: "somebody hears something with an older pass after the removal returned",
    story: [
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "Ben comes to A with the old pass",
      "the program is repaired",
      "the call of the app reaches A, and the removal is stored already",
    ],
  },
  "a new pass takes the head of the core": {
    promise: "somebody who was let in again stays out",
    story: [
      "the call of the app reaches A",
      "a change of Ann is stored",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "the app lets Ben in again",
      "A sends Ben away with the new pass",
    ],
  },
  "a person stays connected while nobody can store the removal": {
    promise: "somebody who is out here hears something with an older pass",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "Ben comes to A with the old pass",
      "the call of the app reaches A: not removed yet, but out here",
    ],
  },
  "a removal returns, and nobody has stored it": {
    promise: "a removal has returned, and it is not stored",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "the call of the app reaches A: removed",
    ],
  },
  '"not removed yet" is answered as "removed"': {
    promise: "somebody hears something with an older pass after the removal returned",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "the call of the app reaches A: removed",
      "A starts again",
      "A takes the canvas",
      "Ben comes to A with the old pass",
    ],
  },
  "a room that opens again forgets who is out": {
    promise: "somebody who is out here hears something with an older pass",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "the call of the app reaches A: not removed yet, but out here",
      "A opens the canvas again",
      "Ben comes to A with the old pass",
    ],
  },
  "the position decides who is out": {
    promise: "somebody who is out here hears something with an older pass",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "Ben gets a pass before the call",
      "the call of the app reaches A: not removed yet, but out here",
      "Ben comes to A with the old pass",
    ],
  },
  "a stored removal does not end the time outside": {
    promise: "somebody who was let in again stays out",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "the call of the app reaches A: not removed yet, but out here",
      "the program is repaired",
      "A opens the canvas again",
      "the call of the app reaches A",
      "A sends the removal",
      "the journal stores the removal from A",
      "A opens the canvas again",
      "the app lets Ben in again",
      "A sends Ben away with the new pass",
    ],
  },
  "the time outside has no end": {
    promise: "somebody who was let in again stays out",
    story: [
      "a change of Ann is stored",
      "A opens the canvas again",
      "the call of the app reaches A: not removed yet, but out here",
      "every pass from before the call ends",
      "the time outside ends on A",
      "the app lets Ben in again",
      "A sends Ben away with the new pass",
    ],
  },
};
