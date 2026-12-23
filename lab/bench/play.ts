import type { Difference } from "./canvas.ts";
import type { AnyWorkload } from "./workloads.ts";
import { openWorld, type Watched } from "./world.ts";

/** A wrong canvas has no readings, so nobody can use them by mistake. */
export type Played<Reading> =
  | { tag: "right"; readings: Map<string, Reading> }
  | { tag: "wrong"; where: string; difference: Difference };

/** Measures one step. It must call `run` once. */
export type Measure<Reading> = (watched: Watched, run: () => Promise<void>) => Promise<Reading>;

/** Runs one workload in a new world. */
export async function play<Reading>(
  workload: AnyWorkload,
  measure: Measure<Reading>,
): Promise<Played<Reading>> {
  const watched = await openWorld();
  const readings = new Map<string, Reading>();

  const wrong = (step: string, difference: Difference) =>
    ({ tag: "wrong", where: `${workload.name}, ${step}`, difference }) as const;

  try {
    const steps = await workload.open(watched.world);

    for (const { name, run } of steps) {
      readings.set(name, await measure(watched, run));

      const difference = watched.checkTabs();

      if (difference !== undefined) {
        return wrong(name, difference);
      }
    }

    const difference = await watched.checkFile();

    return difference === undefined
      ? { tag: "right", readings }
      : wrong("the stored canvas at the end", difference);
  } finally {
    await watched.close();
  }
}
