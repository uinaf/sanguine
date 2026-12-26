import type { Difference } from "./canvas.ts";
import { type CheckReading, extendsEveryMs, type Measure, play, restMs } from "./play.ts";
import type { AnyWorkload } from "./workloads.ts";
import type { Work } from "./world.ts";

export type Counts = Record<string, number>;

export const wholeWorkload = "the whole workload";

/** The counts of each step of each workload. Peaks belong to the whole workload. */
export type Measured = Record<string, Record<string, Counts>>;

const coreCount = "allocations in the server's core";

const subtract = (before: Work, after: Work): Counts => ({
  "messages to the server": after.traffic.messagesToServer - before.traffic.messagesToServer,
  "bytes to the server": after.traffic.bytesToServer - before.traffic.bytesToServer,
  "messages to the tabs": after.traffic.messagesToTabs - before.traffic.messagesToTabs,
  "bytes to the tabs": after.traffic.bytesToTabs - before.traffic.bytesToTabs,
  "writes to the devices": after.traffic.deviceWrites - before.traffic.deviceWrites,
  "disk syncs": after.syncs - before.syncs,
  "database transactions": after.server.transactions - before.server.transactions,
  "database rows written": after.server.rows - before.server.rows,
  [coreCount]: after.server.allocations - before.server.allocations,
  "allocations in the tabs' cores": after.tabs.allocations - before.tabs.allocations,
});

const withoutRace = ({ takesSnapshots }: AnyWorkload, counts: Counts): Counts =>
  Object.fromEntries(
    Object.entries(counts).filter(([name]) => !takesSnapshots || name !== coreCount),
  );

const ofClaims: Counts = {
  "disk syncs": restMs.counted / extendsEveryMs,
  "database transactions": restMs.counted / extendsEveryMs,
  "database rows written": restMs.counted / extendsEveryMs,
};

const checkCounts: CheckReading<Counts> = (counts, isQuiet) =>
  isQuiet || Object.entries(counts).some(([name, count]) => count > (ofClaims[name] ?? 0))
    ? undefined
    : {
        expected: "a step that costs work, or is quiet on purpose",
        got: "nothing but the extensions of the claim",
      };

export type Counted =
  | { tag: "right"; measured: Measured }
  | { tag: "wrong"; where: string; difference: Difference };

export async function countAll(workloads: ReadonlyArray<AnyWorkload>): Promise<Counted> {
  const measured: Measured = {};

  for (const workload of workloads) {
    let [server, tabs] = [0, 0];

    const measure: Measure<Counts> = async ({ look }, run, rest) => {
      const before = await look();

      await run();
      await rest();

      const after = await look();

      server = Math.max(server, after.server.peakKiB);
      tabs = Math.max(tabs, after.tabs.peakKiB);

      return withoutRace(workload, subtract(before, after));
    };

    const played = await play(workload, "counted", measure, checkCounts);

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
