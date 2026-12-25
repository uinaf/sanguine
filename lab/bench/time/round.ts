import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { readLoad } from "../load.ts";
import { play } from "../play.ts";
import { workloads } from "../workloads.ts";
import type { Reading, Round } from "./reading.ts";

function say(round: Round): void {
  process.stdout.write(`${JSON.stringify(round)}\n`);
}

await runMain(async () => {
  const workload = workloads.find(({ name }) => name === process.argv[2]);

  if (workload === undefined) {
    throw new CouldNotRun(`there is no workload "${process.argv[2]}"`);
  }

  const played = await play<Reading>(workload, "timed", async ({ settle, look }, run, rest) => {
    const before = await settle();
    const usedBefore = process.cpuUsage();
    const start = performance.now();

    await run();

    const timeMs = performance.now() - start;
    const used = process.cpuUsage(usedBefore);
    const ended = (await look()).server.load;

    await rest();

    const { load } = (await look()).server;
    const tabsPeak = readLoad(0).peakKiB;
    const after = await settle();

    return {
      timeMs,
      cpuMs: ended.cpuMs - before.server.cpuMs + (used.user + used.system) / 1000,
      serverPeakKiB: load.peakKiB,
      tabsPeakKiB: tabsPeak,
      serverKeptKiB: after.server.keptKiB,
      tabsKeptKiB: after.tabs.keptKiB,
    };
  });

  say(
    played.tag === "right"
      ? { tag: "right", readings: Object.fromEntries(played.readings) }
      : { tag: "wrong", where: played.where, ...played.difference },
  );

  return exit.ok;
});
