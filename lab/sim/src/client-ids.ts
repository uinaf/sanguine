import type { Clients } from "@sanguine.build/room";

const mostMs = 5000;

type Call = keyof Clients;

type Question = {
  readonly canvas: string;
  readonly call: Call;
  readonly since: number;
  readonly standstills: number;
};

type Watched = {
  readonly clients: Clients;
  readonly gaveUp: (canvas: string) => Call | undefined;
};

/** The questions about client ids that have no answer yet, each since the first one of its page. */
export function watchClientIds(
  real: Clients,
  now: () => number,
  standstills: () => number,
): Watched {
  const open = new Set<Question>();
  const answered = new WeakMap<object, { readonly since: number; readonly at: number }>();

  async function ask<Answer>(
    question: Question,
    sender: object,
    act: () => Promise<Answer>,
  ): Promise<Answer> {
    open.add(question);

    try {
      return await act();
    } finally {
      open.delete(question);
      answered.set(sender, { since: question.since, at: now() });
    }
  }

  return {
    clients: {
      knows: async (canvas, client, sender) =>
        ask({ canvas, call: "knows", since: now(), standstills: standstills() }, sender, () =>
          real.knows(canvas, client, sender),
        ),
      remember: async (canvas, client, sender) => {
        const before = answered.get(sender);
        const since = before?.at === now() ? before.since : now();

        return ask({ canvas, call: "remember", since, standstills: standstills() }, sender, () =>
          real.remember(canvas, client, sender),
        );
      },
    },
    gaveUp: (canvas) => {
      const question = open.values().find((each) => {
        const waited = now() - each.since;

        return (
          each.canvas === canvas &&
          (waited === mostMs || (waited > mostMs && each.standstills < standstills()))
        );
      });

      if (question !== undefined) {
        open.delete(question);
      }

      return question?.call;
    },
  };
}
