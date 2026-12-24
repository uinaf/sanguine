import type { Difference } from "./canvas.ts";
import { play } from "./play.ts";
import type { AnyWorkload } from "./workloads.ts";
import type { Work } from "./world.ts";

export type Counts = Record<string, number>;

export const wholeWorkload = "the whole workload";

/** The counts of each step of each workload. Peaks belong to the whole workload. */
export type Measured = Record<string, Record<string, Counts>>;

const subtract = (before: Work, after: Work): Counts => ({
  "messages to the server": after.traffic.messagesToServer - before.traffic.messagesToServer,
  "bytes to the server": after.traffic.bytesToServer - before.traffic.bytesToServer,
  "messages to the tabs": after.traffic.messagesToTabs - before.traffic.messagesToTabs,
  "bytes to the tabs": after.traffic.bytesToTabs - before.traffic.bytesToTabs,
  "disk syncs": after.syncs - before.syncs,
  "database rows written": after.server.rows - before.server.rows,
  "allocations in the server's core": after.server.allocations - before.server.allocations,
  "allocations in the tabs' cores": after.tabs.allocations - before.tabs.allocations,
});

export type Counted =
  | { tag: "right"; measured: Measured }
  | { tag: "wrong"; where: string; difference: Difference };

export async function countAll(workloads: ReadonlyArray<AnyWorkload>): Promise<Counted> {
  const measured: Measured = {};

  for (const workload of workloads) {
    let [server, tabs] = [0, 0];

    const played = await play(workload, async ({ look }, run) => {
      const before = await look();

      await run();

      const after = await look();

      server = Math.max(server, after.server.peakKiB);
      tabs = Math.max(tabs, after.tabs.peakKiB);

      return subtract(before, after);
    });

    if (played.tag === "wrong") {
      return played;
    }

    measured[workload.name] = {
      ...Object.fromEntries(played.readings),
      [wholeWorkload]: {
        "peak KiB of the server's core": server,
        "peak KiB of the largest tab's core": tabs,
      },
    };
  }

  return { tag: "right", measured };
}
