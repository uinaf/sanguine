import { out } from "./budget.ts";
import type { Clock } from "./clock.ts";
import { type EndAccess, RequestConflict, sameEnd } from "./ends.ts";

/**
 * Who is shut out of a canvas although no removal is stored (S17). It stands beside the rooms, so a room
 * that ends and opens again does not forget it. A connection without a pass is not asked, because its host
 * says who that is. So an agent inside the server can still go on.
 *
 * Nobody is forgotten when their time is over, because a clock that was ahead can go back, and then their
 * old pass is good again.
 */
export type Out = {
  /**
   * Counts from the last call, and never ends earlier than it did before. Every connection with a pass at
   * this canvas is asked at once.
   */
  readonly shut: (
    canvas: string,
    personId: string,
    request?: EndAccess,
    history?: string,
    checking?: boolean,
  ) => void;
  /** Only the current history can prove that a pending request is in its retained log. */
  readonly opened: (canvas: string, history: string) => ReadonlyArray<EndAccess>;
  /** A retained entry proves this exact call was stored or its id belonged to another call. */
  readonly resolved: (
    canvas: string,
    history: string,
    request: EndAccess,
    result: "stored" | "conflict",
  ) => void;
  readonly check: (canvas: string, request: EndAccess) => void;
  readonly has: (canvas: string, personId: string) => boolean;
  /** Calls `look` after each change. Gives what ends that. */
  readonly watch: (canvas: string, look: () => void) => () => void;
};

type Shut = { until: number; request: EndAccess | undefined; checkingIn: string | undefined };

export function newOut({ now }: Pick<Clock, "now">): Out {
  const people = new Map<string, Map<string, Array<Shut>>>();
  const histories = new Map<string, string>();
  const watching = new Map<string, Set<() => void>>();

  return {
    shut: (canvas, personId, request, history, checking) => {
      if (history !== undefined) {
        histories.set(canvas, history);
      }

      const known = people.get(canvas) ?? new Map<string, Array<Shut>>();
      const calls = known.get(personId) ?? [];

      const earlier = calls.find((call) =>
        request && call.request ? sameEnd(request, call.request) : request === call.request,
      );

      const until = now() + out.keptMs;

      if (earlier) {
        earlier.until = Math.max(earlier.until, until);
      } else {
        calls.push({ until, request, checkingIn: checking ? history : undefined });
      }

      people.set(canvas, known.set(personId, calls));

      const failures: Array<unknown> = [];

      for (const look of [...(watching.get(canvas) ?? [])]) {
        try {
          look();
        } catch (error) {
          failures.push(error);
        }
      }

      if (failures.length > 0) {
        throw new AggregateError(failures, "the connections of a canvas were not all asked");
      }
    },
    check: (canvas, request) => {
      for (const calls of people.get(canvas)?.values() ?? []) {
        for (const { request: pending } of calls) {
          if (
            pending &&
            pending.requestId.join() === request.requestId.join() &&
            !sameEnd(pending, request)
          ) {
            throw new RequestConflict("another local removal has this request id");
          }
        }
      }
    },
    opened: (canvas, history) => {
      if (people.has(canvas)) {
        histories.set(canvas, history);
      }

      const pending: Array<EndAccess> = [];

      for (const calls of people.get(canvas)?.values() ?? []) {
        for (const { request } of calls) {
          if (request !== undefined) {
            pending.push(request);
          }
        }
      }

      return pending;
    },
    resolved: (canvas, history, request, result) => {
      if (histories.get(canvas) !== history || !request.endsRuns) {
        return;
      }

      const known = people.get(canvas);
      const calls = known?.get(request.personId);

      if (
        calls === undefined ||
        (result === "conflict" &&
          !calls.some(
            (call) => call.checkingIn === history && call.request && sameEnd(call.request, request),
          ))
      ) {
        return;
      }

      const left = calls.filter((call) => !call.request || !sameEnd(call.request, request));

      if (left.length === 0) {
        known?.delete(request.personId);

        if (known?.size === 0) {
          people.delete(canvas);
          histories.delete(canvas);
        }
      } else {
        known?.set(request.personId, left);
      }
    },
    has: (canvas, personId) =>
      people
        .get(canvas)
        ?.get(personId)
        ?.some(({ until }) => until > now()) ?? false,
    watch: (canvas, look) => {
      const looks = watching.get(canvas) ?? new Set();

      watching.set(canvas, looks.add(look));

      return () => {
        looks.delete(look);

        if (looks.size === 0 && watching.get(canvas) === looks) {
          watching.delete(canvas);
        }
      };
    },
  };
}

export class OnlyReadable extends Error {
  override readonly name = "OnlyReadable";
}
