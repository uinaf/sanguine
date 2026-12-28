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

const usualWaitMs = 4000;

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
    stopped.throwIfAborted();
    const publish = review.prepare(changes, { note });

    if (!review.canEdit()) {
      return { status: "suggested", suggestion: publish(), held: [] };
    }

    const answer = await canvas.edit<Changes>(changes);

    if (answer.status !== "refused" || answer.code !== "held") {
      return answer;
    }

    stopped.throwIfAborted();
    const held = answer.held ?? [];

    if (attempt === 3) {
      return { status: "suggested", suggestion: publish(), held };
    }

    const wait = held.length === 0 ? usualWaitMs : Math.max(...held.map((node) => node.leftMs));
    await sleep(wait, undefined, { signal: stopped });
  }
}
