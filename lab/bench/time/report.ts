import { arch, cpus, platform, totalmem } from "node:os";

import { type Compared, type Judged, wholeWorkload } from "./judge.ts";
import type { Name } from "./reading.ts";
import type { Side } from "./sides.ts";

const titles: Record<Name, string> = {
  timeMs: "Time",
  cpuMs: "CPU",
  serverPeakKiB: "Server, peak memory",
  tabsPeakKiB: "Tabs, peak memory",
  serverKeptKiB: "Server, kept memory",
  tabsKeptKiB: "Tabs, kept memory",
};

const kibPerMib = 1024;

/** The kind of the machine. Its name says nothing to a reader, and it can be private. */
export function machineKind(): string {
  const all = cpus();
  const memory = Math.round(totalmem() / 1024 ** 3);

  return `${platform()} ${arch()}, ${all.length} × ${all[0]?.model.trim() ?? "unknown"}, ${memory} GiB, Node ${process.versions.node}`;
}

function signed(part: number): string {
  const size = Math.abs(part * 100).toFixed(1);

  return size === "0.0" ? "0.0%" : `${part < 0 ? "−" : "+"}${size}%`;
}

const amount = (reading: Name, value: number): string =>
  reading.endsWith("Ms") ? `${value.toFixed(1)} ms` : `${(value / kibPerMib).toFixed(1)} MiB`;

const row = (one: Compared): string =>
  [
    "",
    ...[one.workload, one.step, titles[one.reading]],
    ...[amount(one.reading, one.old), amount(one.reading, one.new)],
    one.verdict === "same" ? signed(one.change) : `**${signed(one.change)}, ${one.verdict}**`,
    `${signed(one.lowest)} to ${signed(one.highest)}`,
    `${one.lost} of ${one.blocks}`,
    signed(one.visible),
    "",
  ]
    .join(" | ")
    .trim();

const table = (rows: ReadonlyArray<Compared>): string =>
  [
    "| Workload | Step | Reading | Old | New | Change | Range | Lost | Sees from |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows.map(row),
  ].join("\n");

const say = ({ workload, step, reading, change, lost, blocks }: Compared): string =>
  `${workload}, ${step}: ${titles[reading]} ${signed(change)}, lost ${lost} of ${blocks}`;

export function verdictOf(judged: Judged): string {
  const { tag, compared } = judged;

  if (tag === "restless") {
    return [
      "No verdict: this machine is too restless. It could only see",
      ...judged.restless.map(
        ({ workload, reading, visible }) =>
          `- a slowdown from ${signed(visible)} in "${workload}", ${titles[reading]}`,
      ),
    ].join("\n");
  }

  const worse = compared.filter(({ verdict }) => verdict === "worse");

  return tag === "worse"
    ? ["The new build is worse:", ...worse.map((one) => `- ${say(one)}`)].join("\n")
    : "The new build is not worse";
}

const describe = ({ name, revision, core, plant }: Side): string =>
  `- **${name}:** ${revision}${plant === undefined ? "" : ` with ${plant}`}, core.wasm ${core}`;

export function writeReport(sides: ReadonlyArray<Side>, judged: Judged, tookMs: number): string {
  const whole = judged.compared.filter(({ step }) => step === wholeWorkload);
  const steps = judged.compared.filter(({ step }) => step !== wholeWorkload);

  return `${verdictOf(judged)}

${sides.map(describe).join("\n")}
- **Machine:** ${machineKind()}
- **Rounds:** ${judged.compared[0]?.blocks ?? 0} blocks of two rounds for each build, in ${Math.round(tookMs / 60_000)} minutes

${table(whole)}

<details><summary>Each step</summary>

${table(steps)}

</details>
`;
}
