import type { Difference } from "./canvas.ts";
import { play } from "./play.ts";
import type { AnyWorkload } from "./workloads.ts";
import type { Work } from "./world.ts";

export type Counts = Record<string, number>;

/** The counts of each step of each workload. */
export type Measured = Record<string, Record<string, Counts>>;

const subtract = (before: Work, after: Work): Counts => ({
  "messages to the server": after.traffic.messagesToServer - before.traffic.messagesToServer,
  "bytes to the server": after.traffic.bytesToServer - before.traffic.bytesToServer,
  "messages to the tabs": after.traffic.messagesToTabs - before.traffic.messagesToTabs,
  "bytes to the tabs": after.traffic.bytesToTabs - before.traffic.bytesToTabs,
  "disk syncs": after.syncs - before.syncs,
  "database rows written": after.server.rows - before.server.rows,
  "allocations in the server's core": after.server.allocations - before.server.allocations,
  "peak KiB of the server's core": after.server.peakKiB,
  "allocations in the tabs' cores": after.tabs.allocations - before.tabs.allocations,
  "peak KiB of the largest tab's core": after.tabs.peakKiB,
});

export type Counted =
  | { tag: "right"; measured: Measured }
  | { tag: "wrong"; where: string; difference: Difference };

export async function countAll(workloads: ReadonlyArray<AnyWorkload>): Promise<Counted> {
  const measured: Measured = {};

  for (const workload of workloads) {
    const played = await play(workload, async ({ look }, run) => {
      const before = await look();

      await run();

      return subtract(before, await look());
    });

    if (played.tag === "wrong") {
      return played;
    }

    measured[workload.name] = Object.fromEntries(played.readings);
  }

  return { tag: "right", measured };
}
