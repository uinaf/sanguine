/**
 * What the page says about a rule that no kept break names. `test`: somebody took the rule out, and this
 * test failed. `open`: the issues that build it, or the rest of it. `why`: there is nothing to take out.
 */
export type Seen = {
  readonly test?: `${string}.test.ts > ${string}`;
  readonly open?: ReadonlyArray<number>;
  readonly why?: string;
};

export const seen: Readonly<Record<string, Seen>> = {
  J1: { test: "packages/core/test/examples.test.ts > a group with a refusal and a repeat" },
  J2: {
    test: "packages/room/test/room.test.ts > a lost answer is unknown: the same batch goes again and is saved once",
  },
  J7: { why: "It says what the journal does not have" },
  J9: {
    test: "packages/room/test/refusals.test.ts > a client that came back while the room asked hears refused only after a new question",
  },
  J11: {
    test: "packages/journal/test/postgres.test.ts > a database is checked again on each write, and a copy answers nothing",
    open: [41],
  },
  O1: {
    test: "packages/room/test/opening.test.ts > a server that loses its claim while it opens a room steps down, and the next one opens",
  },
  O4: { open: [76] },
  O5: { why: "The condition is in O9" },
  O7: {
    test: "packages/room/test/quiet.test.ts > a quiet room says why an edit waits, only to its page, and sends all away after 30 seconds",
  },
  O8: {
    test: "packages/room/test/room.test.ts > a room that loses its claim halfway through a large group stops there",
  },
  O10: {
    test: "packages/journal/test/sqlite.test.ts > a claim for a Stop takes a canvas at once, and loses it only when it is stored",
    open: [76],
  },
  O11: {
    test: "packages/journal/test/sqlite.test.ts > an attempt gets its own claim again, and nothing after it was given back",
  },
  R1: {
    test: "packages/core/test/refusals.test.ts > an open group already shows its new floor in the decided copy only",
  },
  E2: {
    open: [39],
    why: "The rest of E2 has no test of its own yet",
  },
  E4: {
    test: "packages/core/test/refusals.test.ts > the floor forgets every number below it, never above the edit's own number",
    open: [39],
  },
  E6: { open: [39] },
  E10: { open: [39] },
  S1: {
    test: "packages/client/test/runs.test.ts > a stop is done by its own entry, also when the end and the undo come together",
    open: [48],
  },
  S2: { open: [48, 76] },
  S3: { open: [48] },
  S4: { open: [48] },
  S5: { open: [48] },
  S6: {
    test: "packages/room/test/gate.test.ts > who may only look sends no drag and holds nothing, also what they held before",
    open: [47],
  },
  S9: {
    test: "packages/room/test/door.test.ts > a save is on its way as soon as it is sent, so that nothing closes the door in between",
    open: [48],
  },
  S10: {
    test: "packages/access/test/held.test.ts > a new pass for another person ends the connection",
  },
  S13: { open: [47] },
  S16: { open: [47, 48] },
  S17: { open: [48] },
  H2: {
    test: "packages/room/test/holds.test.ts > while the change of an agent is being stored, nobody gets a new hold",
  },
  H3: { test: "packages/room/test/holds.test.ts > no hold outlives a claim with 250 ms left" },
  H7: {
    test: "packages/core/test/tree.test.ts > a hold covers what the group itself moved into it, and no longer what left it",
    open: [60],
  },
  H8: {
    test: "packages/room/test/holds.test.ts > a hold ends after 4 seconds, unless its page renews it",
  },
  H12: {
    test: "packages/room/test/holds.test.ts > a hold that waits goes before the next group, also when an agent never stops",
  },
  U5: { test: "model/test/examples.test.ts > an undo in a tree" },
  U6: { test: "model/test/examples.test.ts > an undo in a tree" },
  U7: {
    test: "packages/journal/test/sqlite.test.ts > one entry undoes 10,000 native changes on SQLite, also after a kill",
  },
  U8: {
    test: "packages/server/test/undo-limit.test.ts > an undo whose answer was lost is still saved when it comes again after 1,000 closings",
  },
  U9: {
    test: "model/test/two-undos.test.ts > two undos after each short story, apart and in one group",
  },
  P1: {
    test: "packages/room/test/snapshots.test.ts > the next snapshot waits until the log since the last one is as large as that one",
  },
  P3: {
    test: "packages/core/test/snapshots.test.ts > a snapshot stays as it was at its first part, whatever is saved between two parts",
  },
  P4: { open: [41] },
  P5: {
    test: "model/test/ended-together.test.ts > runs that one end of access ended can each be undone, also after a snapshot",
  },
  P6: { open: [41] },
  P7: {
    test: "packages/room/test/snapshots.test.ts > the oldest of three goes, with its parts, after both newer ones were read",
  },
  P10: { open: [98] },
  W1: {
    test: "packages/room/test/sending.test.ts > a piece is encoded once while somebody is behind, and forgotten after that",
  },
  W3: {
    test: "packages/room/test/window.test.ts > readers that are behind at the same place share their bytes",
  },
  W5: {
    test: "packages/room/test/window.test.ts > a page that guesses a mark loses its connection",
  },
  W7: {
    test: "packages/room/test/quiet.test.ts > a quiet room sends nothing about its canvas, and then everything in order",
    open: [48],
  },
  W8: {
    test: "packages/room/test/window.test.ts > the 513th person hears that the canvas is full, and one of the others can come back",
  },
  W9: {
    open: [89],
    why: "Shared drawings show pointer drags of up to 32 marks. Larger selections and the card demo show the drop only",
  },
  T1: { open: [60] },
  T2: { open: [60] },
  T3: { open: [60] },
  T4: { open: [60] },
  T5: { open: [60] },
  T6: { open: [60] },
  T7: { open: [60] },
  T8: { open: [60] },
  T9: { open: [61] },
};
