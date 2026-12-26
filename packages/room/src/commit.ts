import type { Batch, Journal, Known, Owner } from "@sanguine.build/journal";

import { patience } from "./budget.ts";
import type { Clock } from "./clock.ts";

export type BatchState = "waiting" | "unsure";

/** What a batch came to. Neither `unknown` nor `unavailable` is here, because they never end one. */
export type Outcome =
  | { tag: "stored"; head: number }
  | { tag: "known"; edits: ReadonlyArray<Known | undefined> }
  | { tag: "stepped down" | "too large" };

/** The answer, or nothing when it fails, comes too late, or the room stops before it. */
export async function answerTo<Answer>(
  call: () => Promise<Answer>,
  clock: Clock,
  stopped: AbortSignal,
): Promise<Answer | undefined> {
  const over = new AbortController();

  const end = () => {
    over.abort();
  };

  const late = async (): Promise<undefined> => {
    await clock.sleep(patience.answerMs, over.signal);
  };

  stopped.addEventListener("abort", end, { once: true });

  try {
    return await Promise.race([call().catch(() => undefined), late()]);
  } finally {
    stopped.removeEventListener("abort", end);
    end();
  }
}

export const pauseAfter = (attempt: number, clock: Clock, stopped: AbortSignal): Promise<void> =>
  clock.sleep(
    Math.min(patience.betweenMs * 2 ** Math.min(attempt - 1, 16), patience.longestBetweenMs),
    stopped,
  );

/**
 * Sends one batch until its end is known. After one "unknown" it can still land, so then only
 * "stored" or a lost claim ends it.
 */
export async function store(
  journal: Pick<Journal, "commit">,
  batch: Batch,
  clock: Clock,
  stopped: AbortSignal,
  onState: (state: BatchState) => void,
  beforeRetry: () => void,
  onSpace: (isFull: boolean) => void = () => {},
): Promise<Outcome> {
  let isUnsure = false;

  onState("waiting");

  for (let attempt = 1; !stopped.aborted; attempt += 1) {
    const answer = (await answerTo(() => journal.commit(batch), clock, stopped)) ?? {
      tag: "unknown",
    };

    onSpace("reason" in answer && answer.reason === "full");

    switch (answer.tag) {
      case "stored":
      case "known":
        return answer;
      case "fenced":
      case "conflict":
        return { tag: "stepped down" };
      case "unknown":
        isUnsure = true;
        onState("unsure");
        break;
      case "failed":
        if (answer.reason === "too_large") {
          return { tag: isUnsure ? "stepped down" : "too large" };
        }

        break;
    }

    await pauseAfter(attempt, clock, stopped);
    beforeRetry();
  }

  return { tag: "stepped down" };
}

/** Asks until the journal says if the claim still holds (J8). After a stop it says no. */
export async function stillOwns(
  journal: Pick<Journal, "renew">,
  owner: Owner,
  clock: Clock,
  stopped: AbortSignal,
  beforeRetry: () => void,
): Promise<boolean> {
  for (let attempt = 1; !stopped.aborted; attempt += 1) {
    const answer = await answerTo(() => journal.renew(owner), clock, stopped);

    if (answer !== undefined) {
      return answer === "held" && !stopped.aborted;
    }

    await pauseAfter(attempt, clock, stopped);
    beforeRetry();
  }

  return false;
}
