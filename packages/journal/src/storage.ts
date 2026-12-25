import type { ClaimingJournal, ClientIds } from "./journal.ts";

/** What a server keeps its canvases in. `close` runs after the last canvas has closed. */
export type Stores = {
  readonly journal: ClaimingJournal;
  readonly clients: ClientIds;
  readonly close?: () => Promise<void>;
};

export type StorageTools = {
  /** Gives a new history id. */
  readonly newHistory: () => string;
  /** Hears what the operator should know, and the server starts all the same. */
  readonly report: (problem: Error) => void;
};

/** A place for canvases. It opens when a server starts, and `name` is what the server prints. */
export type Storage = {
  readonly name: string;
  readonly open: (tools: StorageTools) => Promise<Stores>;
};
