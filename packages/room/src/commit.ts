import type { Answer, Batch, Journal } from "@sanguine.build/journal";

export type Clock = {
  /** Ends early when `stopped` does. */
  readonly sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
};

export type BatchState = "waiting" | "unsure";

/** What a batch came to. `unknown` is not among them, because it never ends a batch. */
export type Outcome =
  | { tag: "stored"; head: number }
  | { tag: "stepped down" }
  | { tag: "not stored"; reason: "unavailable" | "too_large"; tooLarge: boolean };

export const patience = { answerMs: 5000, betweenMs: 100, longestBetweenMs: 5000, attempts: 5 };

async function ask(journal: Journal, batch: Batch, clock: Clock): Promise<Answer> {
  const answered = new AbortController();

  const late = async (): Promise<Answer> => {
    await clock.sleep(patience.answerMs, answered.signal);

    return { tag: "unknown" };
  };

  try {
    return await Promise.race([
      journal.commit(batch).catch((): Answer => ({ tag: "unknown" })),
      late(),
    ]);
  } finally {
    answered.abort();
  }
}

/**
 * Sends one batch until its end is known. Only an answer to every attempt that says "failed" proves
 * that it is not stored. After one "unknown" it can still land, so only the journal ends it.
 */
export async function store(
  journal: Journal,
  batch: Batch,
  clock: Clock,
  stopped: AbortSignal,
  onState: (state: BatchState) => void,
): Promise<Outcome> {
  let isUnsure = false;
  let tooLarge = false;

  onState("waiting");

  for (let attempt = 1; !stopped.aborted; attempt += 1) {
    const answer = await ask(journal, batch, clock);

    switch (answer.tag) {
      case "stored":
        return answer;
      case "fenced":
      case "conflict":
        return { tag: "stepped down" };
      case "unknown":
        isUnsure = true;
        onState("unsure");
        break;
      case "failed":
        tooLarge ||= answer.reason === "too_large";

        if (!isUnsure && attempt >= patience.attempts) {
          return { tag: "not stored", reason: answer.reason, tooLarge };
        }

        break;
    }

    await clock.sleep(
      Math.min(patience.betweenMs * 2 ** Math.min(attempt - 1, 16), patience.longestBetweenMs),
      stopped,
    );
  }

  return { tag: "stepped down" };
}
