import type { Server } from "./script.ts";
import type { Setup } from "./shape.ts";

/**
 * Which test reaches the same state with the real room, as `file > title`. A `gap` says why there is
 * none, so that nobody takes the word of the script for the word of a room.
 */
export type Proof = { readonly test: string } | { readonly gap: string };

export type Button = {
  readonly name: string;
  /** What the page says after a press. */
  readonly then: ReadonlyArray<string>;
  /** A known fault (#398). The test fails when the focus stays, so that this line goes with it. */
  readonly losesFocus?: "yes";
};

export type Row = {
  readonly server: Server;
  readonly setup?: Setup;
  /** All words of the page that say how it is, in their order. */
  readonly says: ReadonlyArray<string>;
  /** What a screen reader says by itself. It is the same as `says` when it is missing. */
  readonly hears?: ReadonlyArray<string>;
  /** The buttons that somebody can press, in their order. */
  readonly buttons?: ReadonlyArray<Button>;
  readonly proof: Proof;
};

export const lab = (file: string, title: string): Proof => ({
  test: `lab/test/${file} > ${title}`,
});

export const room = (file: string, title: string): Proof => ({
  test: `packages/room/test/${file} > ${title}`,
});

export const demo = (file: string, title: string): Proof => ({
  test: `examples/main-demo/test/${file} > ${title}`,
});

export const agents = (title: string): Proof => ({
  test: `packages/server/test/agents.test.ts > ${title}`,
});

export const task = "Move every task one week later";
export const line = (how: string): string => `Planner, for you: ${task}. ${how}`;
export const noWayBack = "You cannot take an undo back. Later changes stay.";
export const isOpen = line("2 of 3 cards. Not finished");

/** The same run after a restore. */
export const isOlder = line("1 of 3 cards. Not finished");

const stopOf = (run: string): Button => ({
  name: `Stop: ${task}`,
  then: ["Saving", run, "Stopping"],
});

const undoOf = (run: string): Button => ({
  name: `Undo: ${task}`,
  then: ["Saving", run, "Undoing"],
});

export const stop = stopOf(isOpen);
export const undo = undoOf(isOpen);
export const olderButtons = [stopOf(isOlder), undoOf(isOlder)];
