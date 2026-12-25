import { defineAgent } from "@sanguine.build/effect";
import { Effect, Option } from "effect";

import { lastWeek, Plan, Task } from "./plan.ts";

/** The planner of the Promise version. A stop or an undo interrupts it. */
export const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: Effect.fn(
    function* (canvas) {
      const tasks = yield* canvas.list(Task);
      const inOrder = tasks.toSorted((one, other) => one.y - other.y || one.x - other.x);

      for (const { id } of inOrder) {
        const task = yield* Effect.option(canvas.get(Task, id));

        if (Option.isSome(task) && task.value.week < lastWeek) {
          yield* canvas.edit(Task.update(task.value, { week: task.value.week + 1 }));
          yield* Effect.sleep("60 millis");
        }
      }
    },
    Effect.onInterrupt(() => Effect.log("Planner was interrupted")),
  ),
});
