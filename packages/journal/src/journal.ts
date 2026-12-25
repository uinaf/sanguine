/** The calls of section 1 of `docs/rules.md`. The rules say what each answer means. */
export interface Journal {
  readonly claim: (canvas: string) => Promise<Claim>;
  readonly commit: (batch: Batch) => Promise<Answer>;
  readonly read: (canvas: string, history: string, after: number) => Promise<Reading>;
  /**
   * Asks which of these edits the log has. The answers have the order of the question, and
   * `undefined` means that the log does not have the edit.
   *
   * - It answers from what `commit` stored, also when the entry has left the hot log.
   * - The history id is checked first. If it is not the present one, the answer is `restored`, also
   *   for a question without an edit.
   * - The history id and all answers come from one moment, so nothing is answered partly from before
   *   a commit or a restore.
   * - It throws an error when nobody has claimed the canvas, and when the store does not answer.
   *   Neither ever looks like "the log does not have it". The journal can be used after it.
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
  /**
   * The edits among these entries, each with the position that its entry gets. The caller answers
   * for the position.
   *
   * - They are stored in the same transaction as the entries: all of both, or nothing. An edit that
   *   is alone in its batch counts too, and an entry without an edit needs none.
   * - No edit is stored twice on a canvas. If the log already has one of them, or one stands twice in
   *   this batch, nothing of the batch is stored, and the answer is not `stored`. The caller asks
   *   `find` first, because sending such a batch again never helps.
   * - The same batch again still answers `stored`, and stores nothing.
   */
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
