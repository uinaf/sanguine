import type { Claim, Finding, Journal, Known } from "@sanguine.build/journal";
import { type AnswerOutcome, type Edit, RefusalReason } from "@sanguine.build/proto/v1";

import { looks } from "./budget.ts";
import type { Clock } from "./clock.ts";
import { answerTo, pauseAfter } from "./commit.ts";
import { countsTo } from "./restored.ts";

export type Named = Pick<Edit, "madeIn" | "madeAt" | "random" | "digest">;

/** What the journal said, and the head that the room had when it asked. */
export type Seen = {
  readonly head: number;
  readonly start: number;
  readonly found: Known | undefined;
};

/** Something that waits for the log. `seen` changes when the journal has answered. */
export type Asked = { readonly named: Named; seen: Seen | undefined; isAsking: boolean };

export type Verdict =
  | { readonly tag: "ask" }
  | { readonly tag: "wait" }
  | { readonly tag: "not there"; readonly upTo: number }
  | {
      readonly tag: "there";
      readonly outcome: AnswerOutcome;
      /** Whether it is only true while the claim holds (J8). */
      readonly needsClaim: boolean;
    };

export type Look = {
  /** Answers from memory and from what the journal has said. It never waits. */
  readonly judge: (asked: Asked) => Verdict;
  /** Asks the journal in the next turn. All that wait go in one question, beside the batches of the room. */
  readonly ask: (asked: Asked) => void;
  /** Nobody waits for it any more. */
  readonly forget: (asked: Asked) => void;
  /** These edits are in the log now. */
  readonly remember: (edits: ReadonlyArray<Named & { readonly position: number }>) => void;
};

type Log = {
  readonly journal: Pick<Journal, "find">;
  readonly canvas: string;
  readonly claim: Claim;
  readonly clock: Clock;
  readonly stopped: AbortSignal;
  readonly nextTurn: () => Promise<void>;
  readonly head: () => number;
  readonly stepDown: () => void;
  readonly restored: () => void;
  readonly goOn: () => void;
  readonly beforeRetry: () => void;
};

/** Two edits are the same one exactly when this is the same. */
export const idOf = ({ madeAt, random }: Pick<Named, "madeAt" | "random">): string =>
  `${madeAt} ${random.join()}`;

const refused = (reason: RefusalReason): Verdict => ({
  tag: "there",
  outcome: { case: "refused", value: { reason } },
  needsClaim: true,
});

const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

const sayFound = ({ position, digest }: Known, named: Named): Verdict =>
  isSame(digest, named.digest)
    ? { tag: "there", outcome: { case: "saved", value: { position } }, needsClaim: false }
    : refused(RefusalReason.otherContent);

/**
 * Looks for an edit in the log before anybody decides it (E3). The room remembers what it stored
 * itself, so only an edit that was made before that asks the journal. A room that begins with a log
 * or a snapshot remembers nothing of it: the entries do not name their edits.
 */
export function openLook(log: Log): Look {
  const {
    journal,
    canvas,
    claim,
    clock,
    stopped,
    nextTurn,
    head,
    stepDown,
    restored,
    goOn,
    beforeRetry,
  } = log;

  const known = new Map<string, Known>();
  const asking = new Set<Asked>();
  let isAsking = false;
  let forgottenTo = head();

  function lowestOf({ madeIn, madeAt }: Named): number | undefined {
    const isKnown =
      madeIn === claim.history || claim.earlier.some(({ history }) => history === madeIn);

    return isKnown ? Math.min(madeAt, countsTo(claim, madeIn)) : undefined;
  }

  function judge({ named, seen }: Asked): Verdict {
    const own = known.get(idOf(named));

    if (own !== undefined) {
      return sayFound(own, named);
    }

    const lowest = lowestOf(named);
    const isAbove = named.madeIn === claim.history && named.madeAt > head();
    const isRemembered = lowest !== undefined && lowest >= forgottenTo && !isAbove;

    if (!isRemembered && (seen === undefined || seen.head < forgottenTo)) {
      return { tag: "ask" };
    }

    if (seen?.found !== undefined) {
      return seen.found.position > head() ? { tag: "wait" } : sayFound(seen.found, named);
    }

    if (lowest === undefined || (seen !== undefined && lowest < seen.start - 1)) {
      return {
        tag: "there",
        outcome: { case: "cannotTell", value: {} },
        needsClaim: lowest === undefined,
      };
    }

    return isAbove ? refused(RefusalReason.placeAboveHead) : { tag: "not there", upTo: head() };
  }

  async function find(
    group: ReadonlyArray<Asked>,
    from: number,
  ): Promise<Extract<Finding, { tag: "found" }> | undefined> {
    const place = { canvas, log: "", history: claim.history, fence: claim.fence };
    const ids = group.map(({ named: { madeAt, random } }) => ({ madeAt, random }));

    for (let attempt = 1; !stopped.aborted; attempt += 1) {
      const finding = await answerTo(() => journal.find(place, ids), clock, stopped);

      if (finding?.tag === "restored") {
        restored();
      }

      if (finding !== undefined && finding.tag !== "found") {
        stepDown();

        return undefined;
      }

      if (finding !== undefined && finding.head >= from) {
        return finding;
      }

      await pauseAfter(attempt, clock, stopped);
      beforeRetry();
    }

    return undefined;
  }

  async function askAll(): Promise<void> {
    isAsking = true;

    while (asking.size > 0) {
      await nextTurn();

      const group = [...asking].slice(0, looks.asked);
      const from = head();

      for (const each of group) {
        asking.delete(each);
      }

      if (group.length === 0) {
        break;
      }

      const finding = await find(group, from);

      if (finding === undefined || stopped.aborted) {
        return;
      }

      for (const [index, each] of group.entries()) {
        each.isAsking = false;

        if (each.seen === undefined || each.seen.head < from) {
          each.seen = { head: from, start: finding.start, found: finding.edits[index] };
        }
      }

      goOn();
    }

    isAsking = false;
  }

  return {
    judge,
    ask: (asked) => {
      if (asked.isAsking) {
        return;
      }

      asked.isAsking = true;
      asking.add(asked);

      if (!isAsking) {
        void askAll();
      }
    },
    forget: (asked) => {
      asking.delete(asked);
    },
    remember: (edits) => {
      for (const { position, digest, ...name } of edits) {
        known.set(idOf(name), { position, digest });
      }

      for (const [id, { position }] of known) {
        if (known.size <= looks.kept) {
          break;
        }

        known.delete(id);
        forgottenTo = position;
      }
    },
  };
}
