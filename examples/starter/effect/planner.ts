import { defineAgent } from "@sanguine.build/effect";
import { Effect, Option } from "effect";

import { lastWeek, Plan, Task } from "./plan.ts";

export const planner = defineAgent(Plan, {
  name: "Pretend planner",
  task: "Move every task one week later",
  run: Effect.fn(function* (canvas) {
    const tasks = yield* canvas.list(Task);
    const inOrder = tasks.toSorted((one, other) => one.y - other.y || one.x - other.x);
    let moved = 0;

    for (const { id } of inOrder) {
      const task = yield* Effect.option(canvas.get(Task, id));

      if (Option.isSome(task) && task.value.week < lastWeek) {
        const answer = yield* canvas.edit(Task.update(task.value, { week: task.value.week + 1 }));

        moved += answer.status === "saved" ? 1 : 0;
        yield* Effect.sleep("300 millis");
      }
    }

    return `${moved} tasks moved`;
  }),
});
