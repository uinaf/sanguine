/** A core somewhere else: in a thread, or in an object of its own on Cloudflare. */
export interface AwayCore extends AsyncDisposable {
  readonly version: string;
  /** Takes one input at a time. It throws `Lost` when no answer can come any more. */
  readonly step: (input: Uint8Array) => Promise<Uint8Array>;
}

/**
 * - `trap`: the core stopped.
 * - `memory`: it needs more than its limit.
 * - `silence`: it gave no answer in time.
 * - `gone`: the thread ended.
 */
export class Lost extends Error {
  override readonly name = "Lost";
  readonly why: "trap" | "memory" | "silence" | "gone";

  constructor(why: Lost["why"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.why = why;
  }
}

export const isLost = (error: unknown): error is Lost =>
  Error.isError(error) && error.name === "Lost";
