import { out } from "./budget.ts";
import type { Clock } from "./clock.ts";
import type { Rooms } from "./rooms.ts";

type Shut = {
  readonly at: (position: number) => void;
};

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
  readonly shut: (canvas: string, personId: string) => Shut;
  /**
   * Call it when a room opens, before anybody comes in. When the log has a removal from after the call, the
   * removal counts, and a new pass lets the person in again.
   */
  readonly opened: (canvas: string, endedAt: (personId: string) => number) => void;
  readonly has: (canvas: string, personId: string) => boolean;
  /** Calls `look` after each change. Gives what ends that. */
  readonly watch: (canvas: string, look: () => void) => () => void;
};

type Person = { readonly until: number; calledAt: number };

export function newOut({ now }: Pick<Clock, "now">): Out {
  const people = new Map<string, Map<string, Person>>();
  const watching = new Map<string, Set<() => void>>();

  return {
    shut: (canvas, personId) => {
      const known = people.get(canvas) ?? new Map<string, Person>();

      const before = known.get(personId)?.until ?? -Infinity;

      const person: Person = { until: Math.max(before, now() + out.keptMs), calledAt: Infinity };

      people.set(canvas, known.set(personId, person));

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

      return {
        at: (position) => {
          person.calledAt = position;
        },
      };
    },
    opened: (canvas, endedAt) => {
      const known = people.get(canvas);

      for (const [personId, { calledAt }] of known ?? []) {
        if (endedAt(personId) > calledAt) {
          known?.delete(personId);
        }
      }
    },
    has: (canvas, personId) => (people.get(canvas)?.get(personId)?.until ?? -Infinity) > now(),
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

/**
 * `out_here_only`: the canvas can only be read, so this server shuts the person out for `out.keptMs`.
 * `not_yet`: nothing is stored. Neither is a success, and the call must be made again.
 */
export type Removal = "out_here_only" | "not_yet";

/** The newest position, asked for and proven after the call. It fails when the canvas is not ours. */
export type Newest = { readonly newest: (canvas: string) => Promise<number> };

/** Nothing stores a removal yet (#48), so the package does not export this. */
export async function endAccess(
  rooms: Pick<Rooms, "door"> & Newest,
  { shut }: Out,
  canvas: string,
  personId: string,
): Promise<Removal> {
  const { at } = shut(canvas, personId);

  try {
    at(await rooms.newest(canvas));
    await rooms.door(canvas);

    return "not_yet";
  } catch (error) {
    return Error.isError(error) && error.name === "OnlyReadable" ? "out_here_only" : "not_yet";
  }
}
