import { readPass, type Pass } from "@sanguine.build/access";
import { historyOf, type LiveCanvas, reviewState } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import type { Sender } from "@sanguine.build/proto/v1";
import {
  type Door,
  openReview,
  type Review,
  type Rooms,
  type Suggestion,
} from "@sanguine.build/room";

import { outside } from "../budget.ts";
import { endsWithin } from "../host.ts";
import type { Signer } from "../passes.ts";

type Live = LiveCanvas<AnyCanvas>;

type Target = NonNullable<ReturnType<typeof reviewState>["target"]>;

type RecordOfReview = Suggestion<AnyCanvas>;

type Action = "read" | "approve" | "decline";

export type ReviewCall = (
  canvas: string,
  person: string,
  id: string,
  action?: Action,
) => Promise<RecordOfReview>;

function newBook(canvas: AnyCanvas, { owner, endedAt }: Door, requireAgentApproval: boolean) {
  let lookup: Target | undefined;
  let count = 0;

  const book = openReview({
    canvas,
    history: owner.history,
    requireAgentApproval,
    moment: (person) => ({ now: Date.now(), position: endedAt(person) }),
    target: (id) => lookup?.(id),
  });

  return <T>(
    door: Door,
    pass: Pass,
    live: Live,
    act: (review: Review<AnyCanvas>, target: Target) => T,
  ): T => {
    const { position, target } = reviewState(live);
    const { now, shown } = historyOf(live);

    if (
      !target ||
      !door.isOpen() ||
      now !== pass.history ||
      shown !== now ||
      position !== door.reached().position ||
      live.saveState().waiting > 0
    ) {
      throw new Error("busy");
    }

    lookup = target;

    try {
      const review = book.forPass(pass);

      return act(
        {
          ...review,
          suggest: (changes, options) => {
            if (count >= outside.suggestions) {
              throw new Error("review_full");
            }

            const record = review.suggest(changes, options);
            count += 1;

            return record;
          },
        },
        target,
      );
    } finally {
      lookup = undefined;
    }
  };
}

export function openReviews(
  rooms: Rooms,
  { passes, passFor }: Signer,
  required: boolean,
  canvases: ReadonlyArray<AnyCanvas>,
  people: ReadonlyArray<{ readonly name: string }>,
  open: (canvas: AnyCanvas, sender: Sender) => Promise<Live>,
) {
  const books = new WeakMap<AbortSignal, ReturnType<typeof newBook>>();

  async function visit(canvas: AnyCanvas, sender: Sender, live: Live) {
    const door = await rooms.door(canvas.name);
    const signed = await passFor(canvas.name, sender)(door.reached());

    const result = await readPass(signed, {
      secrets: passes.secrets,
      canvas: canvas.name,
      history: door.owner.history,
    });

    if (result.tag !== "pass") {
      throw new Error("not_allowed");
    }

    const book = books.get(door.ended) ?? newBook(canvas, door, required);
    books.set(door.ended, book);

    const consult = <T>(act: (review: Review<AnyCanvas>, target: Target) => T) =>
      book(door, result.pass, live, act);

    return { consult, room: door.ended };
  }

  const review: ReviewCall = async (name, person, id, action = "read") => {
    const canvas = canvases.find((item) => item.name === name);

    if (!canvas || !people.some((item) => item.name === person)) {
      throw new Error("not_allowed");
    }

    const sender = { id: person };
    await using live = await open(canvas, sender);

    if (!(await endsWithin(outside.startMs, live.loaded))) {
      throw new Error("busy");
    }

    const { consult } = await visit(canvas, sender, live);

    return consult((book) => book[action](id));
  };

  return { review, visit };
}
