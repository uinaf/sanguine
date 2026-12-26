import type { ClaimingJournal, ClientIds, Snapshots } from "./journal.ts";

/** What a server keeps its canvases in. `close` runs after the last canvas has closed. */
export type Stores = {
  readonly journal: ClaimingJournal & Snapshots;
  readonly clients: ClientIds;
  /**
   * Set it only when no other server can open the same store, for example because this one has locked
   * its file. Two servers on one canvas can otherwise lose saved work.
   */
  readonly isAlone?: boolean;
  readonly close?: () => Promise<void>;
};

export type StorageTools = {
  /** Gives a new history id. */
  readonly newHistory: () => string;
  /** Hears what the operator should know. The server starts all the same. */
  readonly report: (problem: Error) => void;
};

/**
 * A place for canvases. It opens when a server starts, and `name` is what the server prints. A journal
 * that has not passed `testJournal` of `@sanguine.build/testing/journal` can lose the work of people.
 */
export type Storage = {
  readonly name: string;
  readonly open: (tools: StorageTools) => Promise<Stores>;
};
