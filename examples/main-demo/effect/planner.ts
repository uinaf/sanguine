import { defineAgent } from "@sanguine.build/effect";
import { Effect, Option } from "effect";

import { type LeftOut, mostTries, tellLeftOut, waitFor } from "../leftOut.ts";
import { lastWeek, Plan, Task } from "./plan.ts";

/** The planner of the Promise version. A stop or an undo interrupts it. */
export const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: Effect.fn(
    function* (canvas) {
      const tasks = yield* canvas.list(Task);
      const inOrder = tasks.toSorted((one, other) => one.y - other.y || one.x - other.x);

      const leftOut: Array<LeftOut> = [];

      let ids = inOrder.map(({ id }) => id);

      for (let tries = 1; ids.length > 0; tries += 1) {
        const holds: Array<Parameters<typeof waitFor>[0][number]> = [];
        const later: typeof ids = [];

        for (const id of ids) {
          const task = yield* Effect.option(canvas.get(Task, id));

          if (Option.isSome(task) && task.value.week < lastWeek) {
            const { title, week } = task.value;
            const answer = yield* canvas.edit(Task.update(task.value, { week: week + 1 }));

            if (answer.status === "refused" && answer.code === "held" && tries < mostTries) {
              later.push(id);
              holds.push(answer.held);
            } else if (answer.status === "refused") {
              leftOut.push({ title, code: answer.code, message: answer.message });
            }

            yield* Effect.sleep("60 millis");
          }
        }

        ids = later;

        if (ids.length > 0) {
          yield* Effect.sleep(waitFor(holds));
        }
      }

      return tellLeftOut(leftOut);
    },
    Effect.onInterrupt(() => Effect.log("Planner was interrupted")),
  ),
});
