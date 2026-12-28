import { setTimeout as sleep } from "node:timers/promises";

import type { EditResult, HeldNode, OpenCanvas } from "@sanguine.build/client/canvas";
import type {
  AnyCanvas,
  ChangeFor,
  KnownChanges,
  OneOrMore,
  ResultsOf,
} from "@sanguine.build/core/define";
import type { Review, Suggestion } from "@sanguine.build/room";

/** Read again after each hold. Only retry a refusal that proves the change was not saved. */
export async function editOrSuggest<C extends AnyCanvas, Changes extends OneOrMore<ChangeFor<C>>>(
  canvas: OpenCanvas<C>,
  {
    read,
    review,
    stopped,
    note,
  }: {
    readonly read: () => Changes & KnownChanges<C, Changes>;
    readonly review: Review<C>;
    readonly stopped: AbortSignal;
    readonly note: string;
  },
): Promise<
  | EditResult<ResultsOf<Changes>>
  | {
      readonly status: "suggested";
      readonly suggestion: Suggestion<C>;
      readonly held: ReadonlyArray<HeldNode>;
    }
> {
  for (let attempt = 1; ; attempt += 1) {
    stopped.throwIfAborted();
    const changes = read();

    if (!review.canEdit()) {
      return { status: "suggested", suggestion: review.suggest(changes, { note }), held: [] };
    }

    const answer = await canvas.edit<Changes>(changes);

    if (answer.status !== "refused" || answer.code !== "held") {
      return answer;
    }

    stopped.throwIfAborted();
    const held = answer.held ?? [];

    if (attempt === 3 || held.length === 0) {
      return { status: "suggested", suggestion: review.suggest(changes, { note }), held };
    }

    await sleep(Math.max(...held.map((node) => node.leftMs)), undefined, { signal: stopped });
  }
}
