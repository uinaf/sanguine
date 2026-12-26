import type { Answer } from "./journal.ts";

export type NotStored = Extract<Answer, { tag: "failed" | "unknown" }>;

type Value = string | number | Uint8Array;

type Row = Readonly<Record<string, string | number | bigint | Uint8Array | null>>;

type Statement = {
  readonly get: (...values: ReadonlyArray<Value>) => Row | undefined;
  readonly all: (...values: ReadonlyArray<Value>) => ReadonlyArray<Row>;
  readonly run: (...values: ReadonlyArray<Value>) => { readonly changes: number | bigint };
  readonly iterate: (...values: ReadonlyArray<Value>) => Iterable<Row>;
};

/**
 * One SQLite, as its host gives it. A blob is a `Uint8Array`. The work of a call runs at once and never
 * waits, and when it throws, nothing of it is stored.
 */
export type Database = {
  readonly prepare: (sql: string) => Statement;
  readonly exec: (sql: string) => void;
  /** Throws when the work is not stored. */
  readonly inTransaction: <Done>(work: () => Done) => Done;
  /** Never throws. `unknown` when the work is there and nobody knows if it is stored. */
  readonly inOneWrite: <Done>(work: () => Done) => Done | NotStored;
  /** For reading alone: everything that the work sees is from one moment. */
  readonly inOneMoment: <Done>(work: () => Done) => Done;
  /** If so many more bytes of this kind may be stored. A host that cannot tell says yes. */
  readonly hasSpaceFor: (kind: "content" | "client" | "stop", bytes: number) => boolean;
};

const shares = { content: 1, client: 1 / 2, stop: 1 / 4 };

/** What a write must leave free, so that a canvas still opens and can be read when nothing is saved. */
export const keepFree =
  (leftBytes: () => number, reserveBytes: number): Database["hasSpaceFor"] =>
  (kind, bytes) =>
    leftBytes() - bytes >= reserveBytes * shares[kind];
