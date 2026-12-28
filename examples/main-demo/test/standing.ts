import { Effect } from "effect";

import { planner as effectPlanner } from "../effect/planner.ts";
import { planner as promisePlanner } from "../planner.ts";

const { STANDS_AFTER } = process.env;
const fail = process.env.FAIL_INSTEAD_OF_WAITING === "1";

/** A test sets it. The agent then does so many edits, and stands still before the next one until the kill. */
export const standsAfter = STANDS_AFTER === undefined ? Infinity : Number(STANDS_AFTER);

export const promiseAgent: typeof promisePlanner = {
  ...promisePlanner,
  run: (canvas, stopped) => {
    let edits = 0;

    return promisePlanner.run(
      {
        ...canvas,
        edit: (changes) => {
          edits += 1;

          if (edits <= standsAfter) {
            return canvas.edit(changes);
          }

          return fail
            ? Promise.reject(new Error("planner fault"))
            : Promise.withResolvers<never>().promise;
        },
      },
      stopped,
    );
  },
};

export const effectAgent: typeof effectPlanner = {
  ...effectPlanner,
  run: (canvas) => {
    let edits = 0;

    return effectPlanner.run({
      ...canvas,
      edit: (changes) => {
        edits += 1;

        if (edits <= standsAfter) {
          return canvas.edit(changes);
        }

        return fail ? Effect.die(new Error("planner fault")) : Effect.never;
      },
    });
  },
};
