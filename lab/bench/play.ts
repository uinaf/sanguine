import type { Difference } from "./canvas.ts";
import type { AnyWorkload } from "./workloads.ts";
import { type How, openWorld, type Watched } from "./world.ts";

/** A wrong canvas has no readings, so nobody can use them by mistake. */
export type Played<Reading> =
  | { tag: "right"; readings: Map<string, Reading> }
  | { tag: "wrong"; where: string; difference: Difference };

/**
 * Measures one step. It must call `run` once, and then `rest`, in which happens what the step put off.
 * A timed run leaves `rest` out, because there the bench asks and waits more than the product works.
 */
export type Measure<Reading> = (
  watched: Watched,
  run: () => Promise<void>,
  rest: () => Promise<void>,
) => Promise<Reading>;

/** Says what is wrong with the reading of a step. */
export type CheckReading<Reading> = (reading: Reading, isQuiet: boolean) => Difference | undefined;

/** How long work that a step put off may still happen, on the simulated clock. Two of them are
 * shorter than `quietMs`, so an empty step costs nothing. */
export const restMs = { counted: 7000, timed: 12_000 };

/** How often a server extends its claims. */
export const extendsEveryMs = 1000;

export const lastStep = "the server stops at the end";

const describe = (tabs: number, objects: string): string =>
  `${tabs} tabs with ${objects} objects each`;

/** Runs one workload in a new world. The server's end is a step too, because work can wait for it. */
export async function play<Reading>(
  workload: AnyWorkload,
  how: How,
  measure: Measure<Reading>,
  checkReading: CheckReading<Reading> = () => undefined,
): Promise<Played<Reading>> {
  const watched = await openWorld(workload.takesSnapshots, how);
  const readings = new Map<string, Reading>();
  const { world, state, rest } = watched;

  const wrong = (step: string, difference: Difference) =>
    ({ tag: "wrong", where: `${workload.name}, ${step}`, difference }) as const;

  try {
    const steps = await workload.open(world);

    await rest(restMs[how]);

    const { objects } = await state();

    const [expected, got] = [
      describe(workload.start.tabs, String(workload.start.objects)),
      describe(objects.length, [...new Set(objects)].join(" or ")),
    ];

    if (expected !== got) {
      return wrong("before the first step", { expected, got });
    }

    for (const { name, passesMs, isQuiet, run } of [
      ...steps,
      { name: lastStep, passesMs: 0, isQuiet: false, run: world.stopServer },
    ]) {
      if (isQuiet && !(passesMs > 0)) {
        return wrong(name, {
          expected: "a quiet step names the time that passes in it",
          got: `${passesMs} ms`,
        });
      }

      let passed = [0, 0];

      const before = await state();

      const reading = await measure(watched, run, async () => {
        const after = await state();

        passed = [
          after.tabsClockMs - before.tabsClockMs,
          after.serverClockMs - before.serverClockMs,
        ];
        await rest(restMs[how]);
      });

      if (passesMs > 0 && passed.some((ms) => ms !== passesMs)) {
        return wrong(name, {
          expected: `${passesMs} ms pass in the tabs and in the server`,
          got: `${passed.join(" and ")} ms`,
        });
      }

      readings.set(name, reading);

      const difference = watched.checkTabs() ?? checkReading(reading, isQuiet);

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
