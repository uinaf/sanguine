import { arch, cpus, platform, totalmem } from "node:os";

import type { Kept } from "./attempts.ts";
import { type Compared, type Judged, margins, mostBlocks, wholeWorkload } from "./judge.ts";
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
    ...[amount(one.reading, one.old), amount(one.reading, one.new), signed(one.change)],
    `${signed(one.lowest)} to ${signed(one.highest)}`,
    `${one.lost} of ${one.blocks}`,
    `${one.below} of ${one.blocks}`,
    one.answer === "not worse" ? one.answer : `**${one.answer}**`,
    "",
  ]
    .join(" | ")
    .trim();

const table = (rows: ReadonlyArray<Compared>): string =>
  [
    "| Workload | Step | Reading | Old | New | Change | Range | Blocks lost | Blocks below the margin | Answer |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
    ...rows.map(row),
  ].join("\n");

const say = (one: Compared): string =>
  `- ${one.workload}, ${one.step}: ${titles[one.reading]} ${signed(one.change)}, lost ${one.lost} of ${one.blocks} blocks, below the margin of ${one.margin}% in ${one.below}`;

const marginsOf = (where: keyof typeof margins): string =>
  `${margins[where].timeMs}% time and CPU, ${margins[where].serverPeakKiB}% peak memory, ${margins[where].serverKeptKiB}% kept memory`;

export function writeAnswer({ answer, compared }: Judged, blocks: number): string {
  const list = (wanted: Compared["answer"], title: string): Array<string> => {
    const found = compared.filter((one) => one.answer === wanted);

    return found.length === 0 ? [] : [title, ...found.map(say)];
  };

  if (answer === "not worse") {
    return "**Not worse.** Each whole workload and each step stayed below its margin.";
  }

  return [
    ...list("worse", "**Worse.** The new build uses more in:"),
    ...list(
      "cannot tell",
      answer === "worse"
        ? "\nIt cannot tell for:"
        : "**Cannot tell.** The blocks do not agree on whether the new build stays below the margin in:",
    ),
    ...(answer === "worse"
      ? []
      : [`\nTry more blocks, with nothing else on the machine: \`--blocks ${blocks * 2}\``]),
  ].join("\n");
}

const describe = ({ name, revision, core, plant }: Side): string =>
  `- **${name}:** ${revision}, core.wasm ${core}${plant === undefined ? "" : `\n- **Planted in new:** ${plant.name}, SHA-256 ${plant.digest}`}`;

const isSelfCheck = (sides: ReadonlyArray<Side>): boolean =>
  sides.every(({ revision, plant }) => revision === sides[0]?.revision && plant === undefined);

export type Report = {
  sides: ReadonlyArray<Side>;
  /** The revision of the judge. */
  judge: string;
  /** Workloads that have other steps in the other revision. */
  leftOut: ReadonlyArray<string>;
  blocks: number;
  judged: Judged;
  attempt: Pick<Kept, "number" | "earlier">;
  raw: { file: string; digest: string };
  tookMs: number;
};

export function writeReport({
  sides,
  judge,
  leftOut,
  blocks,
  judged,
  attempt,
  raw,
  tookMs,
}: Report): string {
  const whole = judged.compared.filter(({ step }) => step === wholeWorkload);
  const steps = judged.compared.filter(({ step }) => step !== wholeWorkload);
  const { number, earlier } = attempt;

  return `${isSelfCheck(sides) ? "Self-check: both sides are the same revision, so this says nothing about a change.\n\n" : ""}${writeAnswer(judged, blocks)}

${sides.map(describe).join("\n")}
- **Bench:** each build ran its own. If it changed too, look there first: \`git diff OLD NEW -- lab/bench\`
- **Left out, because the steps differ:** ${leftOut.join(", ") || "nothing"}
- **Judge:** ${judge}
- **Attempt:** ${number} at this comparison in this checkout${earlier.length === 0 ? "" : `. Before it: ${earlier.join(", ")}`}
- **Raw readings:** ${raw.file}, SHA-256 ${raw.digest}
- **Machine:** ${machineKind()}
- **Blocks:** ${blocks}, each with two rounds of each build, in ${Math.round(tookMs / 60_000)} minutes
- **Margin for a whole workload:** ${marginsOf("whole")}
- **Margin for a step:** ${marginsOf("step")}

"Not worse" needs ${mostBlocks(blocks)} blocks below the margin. "Worse" needs ${mostBlocks(blocks)} blocks lost, and a change of the margin or more. Everything else is "cannot tell".

Old and New are the medians of all rounds. Change compares the two builds inside each block and takes the middle block, so it can differ from New against Old.

${table(whole)}

<details><summary>Each step</summary>

${table(steps)}

</details>
`;
}
