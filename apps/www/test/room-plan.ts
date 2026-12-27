import { firstTasks } from "../../../examples/main-demo/page/firstTasks.ts";
import { Plan, Task } from "../../../examples/main-demo/plan.ts";
import { openRoom } from "../src/room/index.ts";

export { Task };

export { openDrawing } from "../src/room/ink.ts";

export async function openDemo() {
  const room = await openRoom(Plan, (setup) => setup.initialize(firstTasks()));

  return {
    ...room,
    plan: () =>
      room.run({ name: "Move every task one week later", plannedObjects: 40 }, async (agent) => {
        for (const task of agent.list(Task)) {
          const result = await agent.edit(Task.update(task, { week: task.week + 1 }));

          if (result.status !== "saved") {
            throw new Error(result.message);
          }
        }
      }),
    async receipt() {
      const { objects, undos } = await room.receipt();

      const tasks = objects.map(({ fields }) => {
        const title = fields.find(({ name }) => name === "title")?.value.kind;
        const week = fields.find(({ name }) => name === "week");

        if (title?.case !== "text" || week?.value.kind.case !== "whole") {
          throw new Error("A saved task has no title or week");
        }

        return { name: title.value, week: week.value.kind.value, writer: week.writer.id };
      });

      return { tasks, undos };
    },
  };
}
