/** The calls of section 1 of `docs/rules.md`. The rules say what each answer means. */
export interface Journal {
  readonly claim: (canvas: string) => Promise<Claim>;
  readonly commit: (batch: Batch) => Promise<Answer>;
  readonly read: (canvas: string, history: string, after: number) => Promise<Reading>;
  /**
   * Asks which of these edits the log has. The answers have the order of the question. It answers
   * from what `commit` stored, also when their entries have left the hot log.
   */
  readonly find: (canvas: string, history: string, ids: ReadonlyArray<EditId>) => Promise<Finding>;
  /** Asks if the claim still holds, and stores nothing. No answer proves nothing (J8). */
  readonly renew: (owner: Owner) => Promise<"held" | "lost">;
}

export type Claim = { history: string; fence: number; head: number };

/**
 * What an edit gets when a person makes it, and keeps on every try: the position in the log that
 * the page had then, and 16 random bytes. Only both together name an edit.
 */
export type EditId = { madeAt: number; random: Uint8Array };

export type Known = { position: number; digest: Uint8Array };

export type Finding =
  | { tag: "found"; edits: ReadonlyArray<Known | undefined> }
  | { tag: "restored"; history: string };

export type Owner = { canvas: string; history: string; fence: number };

export type Batch = Owner & {
  expectedHead: number;
  batchId: string;
  entries: ReadonlyArray<Uint8Array>;
  /** The edits among these entries, each with the position that its entry gets. */
  edits?: ReadonlyArray<EditId & Known>;
};

export type Answer =
  | { tag: "stored"; head: number }
  | { tag: "fenced"; fence: number }
  | { tag: "conflict"; head: number }
  | { tag: "failed"; reason: "unavailable" | "too_large" }
  | { tag: "unknown" };

export type Reading =
  | { tag: "entries"; entries: Array<{ position: number; entry: Uint8Array }> }
  | { tag: "starts_at"; position: number }
  | { tag: "restored"; history: string };
