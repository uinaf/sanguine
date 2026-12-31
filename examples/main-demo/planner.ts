import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";
import type { HeldNode, OpenCanvas } from "@sanguine.build/client/canvas";

import { type LeftOut, mostTries, tellLeftOut, waitFor } from "./leftOut.ts";
import { lastWeek, Plan, Task } from "./plan.ts";

const pauseMs = 60;

async function moveAll(
  canvas: OpenCanvas<typeof Plan>,
  stopped: AbortSignal,
): Promise<string | undefined> {
  const inOrder = canvas.list(Task).toSorted((one, other) => one.y - other.y || one.x - other.x);

  const leftOut: Array<LeftOut> = [];
  let ids = inOrder.map(({ id }) => id);

  for (let tries = 1; ids.length > 0; tries += 1) {
    const holds: Array<ReadonlyArray<HeldNode> | undefined> = [];
    const later: typeof ids = [];

    for (const id of ids) {
      const task = canvas.get(Task, id);

      if (task !== undefined && task.week < lastWeek) {
        const answer = await canvas.edit(Task.update(task, { week: task.week + 1 }));

        if (answer.status === "refused" && answer.code === "held" && tries < mostTries) {
          later.push(id);
          holds.push(answer.held);
        } else if (answer.status === "refused") {
          leftOut.push({ title: task.title, code: answer.code, message: answer.message });
        }

        await sleep(pauseMs);
      }
    }

    ids = later;

    if (ids.length > 0) {
      await sleep(waitFor(holds), undefined, { signal: stopped }).catch(() => {});
    }
  }

  return tellLeftOut(leftOut);
}

/**
 * A script and no model. It reads each task again before its edit, because a person can edit too. A
 * card that somebody holds comes again at the end, three times at most. It does not try any other
 * refused edit again: somebody has just decided about that card. After a stop or an undo
 * its next edit fails, and it says so.
 */
export const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (canvas, stopped) => {
    try {
      return await moveAll(canvas, stopped);
    } catch (error) {
      if (!stopped.aborted) {
        throw error;
      }

      console.log(`Planner could not go on: ${String(error)}`);

      return undefined;
    }
  },
});
