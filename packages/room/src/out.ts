import { out } from "./budget.ts";
import type { Clock } from "./clock.ts";
import type { Rooms } from "./rooms.ts";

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
  readonly shut: (canvas: string, personId: string) => void;
  readonly has: (canvas: string, personId: string) => boolean;
  /** Calls `look` after each change. Gives what ends that. */
  readonly watch: (canvas: string, look: () => void) => () => void;
};

export function newOut({ now }: Pick<Clock, "now">): Out {
  const people = new Map<string, Map<string, number>>();
  const watching = new Map<string, Set<() => void>>();

  return {
    shut: (canvas, personId) => {
      const untils = people.get(canvas) ?? new Map<string, number>();

      const until = Math.max(untils.get(personId) ?? -Infinity, now() + out.keptMs);

      people.set(canvas, untils.set(personId, until));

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
    has: (canvas, personId) => (people.get(canvas)?.get(personId) ?? -Infinity) > now(),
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

/** Nothing stores a removal yet (#48), so the package does not export this. */
export async function endAccess(
  rooms: Pick<Rooms, "door">,
  { shut }: Out,
  canvas: string,
  personId: string,
): Promise<Removal> {
  shut(canvas, personId);

  try {
    await rooms.door(canvas);

    return "not_yet";
  } catch (error) {
    return Error.isError(error) && error.name === "OnlyReadable" ? "out_here_only" : "not_yet";
  }
}
