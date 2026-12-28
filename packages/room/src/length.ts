import { type LongestLog, usualLongest } from "./budget.ts";
import type { Log } from "./log.ts";

export type LengthState = "short" | "half" | "full" | "damaged";

const waits = (state: LengthState) => state === "full" || state === "damaged";

/** How much log a canvas has since its newest checked snapshot. Its next start has to load all of it. */
export type Length = {
  readonly grow: (entries: ReadonlyArray<Uint8Array>) => void;
  /** A checked snapshot has everything up to here. */
  readonly checked: (position: number) => void;
  readonly isFull: () => boolean;
  /** Tells the operator each state once, until it is over. */
  readonly tell: () => void;
};

export function longestOf(chosen: Partial<LongestLog> = {}): LongestLog {
  const longest = { ...usualLongest, ...chosen };

  const isAllowed = (name: keyof LongestLog) =>
    Number.isInteger(longest[name]) && longest[name] >= 1 && longest[name] <= usualLongest[name];

  if (!isAllowed("entries") || !isAllowed("bytes")) {
    throw new RangeError(
      `a host can only lower how long a log gets, to 1 at least: ${JSON.stringify(longest)}`,
    );
  }

  return longest;
}

export function newLength(
  longest: LongestLog,
  log: Log,
  hear: (state: "half" | "full" | "damaged" | "over", entries: number) => void,
): Length {
  let from = log.openedAt;
  let bytes = log.bytesAfter(from);
  let told: LengthState = "short";

  const entries = (): number => log.head() - from;

  function state(): LengthState {
    if (from < log.openedAt) {
      return "damaged";
    }

    const share = Math.max(entries() / longest.entries, bytes / longest.bytes);

    if (share >= 1) {
      return "full";
    }

    return share >= 0.5 ? "half" : "short";
  }

  function tell(): void {
    const now = state();

    if (waits(told) && !waits(now)) {
      told = "short";
      hear("over", entries());
    }

    if (now !== "short" && now !== told) {
      hear(now, entries());
    }

    told = now;
  }

  return {
    tell,
    isFull: () => waits(state()),
    grow: (more) => {
      bytes = more.reduce((sum, { length }) => sum + length, bytes);
      tell();
    },
    checked: (position) => {
      from = position;
      log.countFrom(from);
      bytes = log.bytesAfter(from);
      tell();
    },
  };
}
