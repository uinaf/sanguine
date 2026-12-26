import type { Clients, Peer, Seat } from "@sanguine.build/room";

const pageMs = 5000;

const opening = { answerMs: 30_000, giveBackMs: 5000 };

type Call = keyof Clients;

type Sender = Peer["sender"];

/** `isHindered`: a fault of the story keeps this answer back. */
export type Asked<Answer> = { readonly isHindered: boolean; readonly answer: Promise<Answer> };

export type List = {
  readonly knows: (...asked: Parameters<Clients["knows"]>) => Asked<boolean>;
  readonly remember: (...asked: Parameters<Clients["remember"]>) => Asked<void>;
};

type Joining = {
  readonly canvas: string;
  since?: number;
  open?: { readonly call: Call; readonly isHindered: boolean };
  isOver: boolean;
};

type Alert = { readonly canvas: string; readonly error: Error };

type Parts = {
  readonly now: () => number;
  readonly stillUntil: () => number;
  readonly saw: (what: string) => void;
  readonly object: (canvas: string, error: Error) => void;
};

export type Waits = {
  readonly enter: (canvas: string, peer: Peer, join: (peer: Peer) => Seat) => Seat;
  readonly clients: (list: List) => Clients;
  /** The room says that it gave up a page. `look` compares that with the page that it sent away. */
  readonly pageGivenUp: (alert: Alert) => void;
  readonly opens: (canvas: string) => void;
  /** An opening hears no answer. That explains only its own end, and not the next opening. */
  readonly loses: (canvas: string) => void;
  readonly explainsOpening: (canvas: string) => boolean;
  readonly look: () => void;
};

/** Which waits of a server may end without an answer, and when. */
export function watchWaits({ now, stillUntil, saw, object }: Parts): Waits {
  const joining = new Map<Sender, Joining>();
  const sentAway: Array<{ readonly canvas: string; readonly call: Call }> = [];
  const alerts: Array<Alert> = [];
  const lost = new Map<string, number>();

  const wakes = (): boolean => now() >= stillUntil() && now() <= stillUntil() + 1;

  const isOver = (since: number): boolean =>
    now() - since === pageMs || (now() - since > pageMs && wakes());

  function end(sender: Sender, page: Joining): void {
    page.isOver = true;
    joining.delete(sender);
  }

  async function ask<Answer>(
    sender: Sender,
    call: Call,
    { answer, isHindered }: Asked<Answer>,
  ): Promise<Answer> {
    const page = joining.get(sender);

    if (page === undefined) {
      return answer;
    }

    page.since ??= now();
    page.open = { call, isHindered };

    try {
      return await answer;
    } finally {
      delete page.open;
    }
  }

  return {
    enter: (canvas, peer, join) => {
      const sender = { ...peer.sender };
      const page: Joining = { canvas, isOver: false };

      joining.set(sender, page);

      const seat = join({
        ...peer,
        sender,
        close: () => {
          const { since, open } = page;

          if (
            !page.isOver &&
            since !== undefined &&
            open !== undefined &&
            isOver(since) &&
            (open.isHindered || wakes())
          ) {
            sentAway.push({ canvas, call: open.call });
          }

          end(sender, page);
          peer.close();
        },
      });

      return {
        ...seat,
        leave: () => {
          end(sender, page);
          seat.leave();
        },
      };
    },
    clients: (list) => ({
      knows: async (...asked) => ask(asked[2], "knows", list.knows(...asked)),
      remember: async (...asked) => ask(asked[2], "remember", list.remember(...asked)),
    }),
    pageGivenUp: (alert) => {
      alerts.push(alert);
    },
    opens: (canvas) => {
      lost.delete(canvas);
    },
    loses: (canvas) => {
      lost.set(canvas, now());
    },
    explainsOpening: (canvas) => {
      const over = (lost.get(canvas) ?? Infinity) + opening.answerMs;

      return now() >= over && now() <= Math.max(over, stillUntil() + 1) + opening.giveBackMs;
    },
    look: () => {
      for (const { canvas, error } of alerts.splice(0)) {
        const at = sentAway.findIndex((each) => each.canvas === canvas);
        const [page] = at === -1 ? [] : sentAway.splice(at, 1);

        if (page === undefined) {
          object(canvas, error);
        } else {
          saw(`page sent away, no answer to ${page.call}`);
        }
      }

      sentAway.length = 0;

      for (const [sender, page] of joining) {
        const { canvas, open, since = Infinity } = page;

        if (open !== undefined && now() - since > pageMs && now() > stillUntil() + 1) {
          end(sender, page);
          object(
            canvas,
            new Error(`a page waits for ${open.call} for more than ${pageMs / 1000} seconds`),
          );
        }
      }
    },
  };
}
