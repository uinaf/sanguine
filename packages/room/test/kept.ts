import { setImmediate } from "node:timers/promises";
import { queryObjects } from "node:v8";

const times = 200;

async function countOnce(): Promise<number> {
  await setImmediate();

  return queryObjects(Object, { format: "count" });
}

/** Some objects go only after the first count. What leaks is there in both. */
async function countObjects(): Promise<number> {
  await countOnce();

  return countOnce();
}

/** How many more objects stay in memory each time that this happens. No step may use `expect`. */
export async function keptEachTime(step: (time: number) => Promise<void>): Promise<number> {
  let before = 0;

  for (let time = 0; time < 2 * times; time += 1) {
    if (time === times) {
      before = await countObjects();
    }

    await step(time);
  }

  return Math.max(0, Math.round(((await countObjects()) - before) / times));
}
