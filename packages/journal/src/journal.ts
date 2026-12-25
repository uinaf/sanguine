/** The calls of section 1 of `docs/rules.md`. The rules say what each answer means. */
export interface Journal {
  readonly claim: (canvas: string) => Promise<Claim>;
  readonly commit: (batch: Batch) => Promise<Answer>;
  readonly read: (canvas: string, history: string, after: number) => Promise<Reading>;
  /** Asks if the claim still holds, and stores nothing. No answer proves nothing (J8). */
  readonly renew: (owner: Owner) => Promise<"held" | "lost">;
}

export type Claim = { history: string; fence: number; head: number };

export type Owner = { canvas: string; history: string; fence: number };

export type Batch = Owner & {
  expectedHead: number;
  batchId: string;
  entries: ReadonlyArray<Uint8Array>;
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
