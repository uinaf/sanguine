import type { Kept } from "./attempts.ts";
import {
  type Codec,
  type CodecAnswer,
  limitRule,
  machineThatCounts,
  unsureUs,
} from "./codec-judge.ts";
import { machineKind } from "./report.ts";
import type { Side } from "./sides.ts";

export type CodecReport = {
  codecs: ReadonlyArray<Codec>;
  /** Missing on a machine that does not count for the limit. */
  answer: CodecAnswer | undefined;
  core: Pick<Side, "revision" | "core" | "blood" | "plant">;
  bench: string;
  attempt: Pick<Kept, "number" | "earlier">;
  raw: { file: string; digest: string };
  tookMs: number;
};

const digits = 3;
const show = (us: number): string => us.toFixed(digits);

const titles: Record<CodecAnswer, string> = {
  under: "Within the limit",
  over: "Over the limit",
  "cannot tell": "Cannot tell",
};

const heads = {
  counts: `| Edit | Limit | Middle block | Range | Within at worst | Over at best | Answer |
| --- | ---: | ---: | ---: | ---: | ---: | --- |`,
  other: `| Edit | Limit | Middle block | Range |
| --- | ---: | ---: | ---: |`,
};

const timeOf = ({ name, limit, us, lowest, highest }: Codec): string =>
  `| ${name} | ${show(limit)} µs | ${show(us)} µs | ${show(lowest)} to ${show(highest)} µs |`;

const row = (codec: Codec): string =>
  `${timeOf(codec)} ${codec.within} of ${codec.blocks} | ${codec.over} of ${codec.blocks} | ${titles[codec.answer]} |`;

export function writeCodecReport({
  codecs,
  answer,
  core: { revision, core, plant, blood },
  bench,
  attempt: { number, earlier },
  raw,
  tookMs,
}: CodecReport): string {
  const sorted = codecs.toSorted((one, other) => one.limit - one.us - (other.limit - other.us));
  const [tightest] = sorted;

  const title =
    answer === undefined
      ? `No answer: this machine does not count. Only ${machineThatCounts} do`
      : titles[answer];

  const distance = Math.abs((tightest?.limit ?? Number.NaN) - (tightest?.us ?? Number.NaN));

  const advice =
    distance <= unsureUs
      ? "It is closer to its limit than this check can tell. More blocks do not help"
      : `Run it with nothing else on the machine, or with \`--blocks ${(tightest?.blocks ?? 0) * 2}\``;

  return `**${title}.** The edit with the least room below its limit is "${tightest?.name}": its messages take ${show(tightest?.us ?? Number.NaN)} of ${show(tightest?.limit ?? Number.NaN)} µs in WebAssembly.${
    answer === "cannot tell" ? `\n\n${advice}` : ""
  }

- **Limit:** ${limitRule}. It is provisional until #23 has an answer. The answer is about the edits in the table only
- **Margin:** ${show(unsureUs)} µs. "Within" and "over" need this much distance from the limit. It comes from the differences that we saw, and is no upper bound
- **Core:** ${revision}, Blood ${blood}, core.wasm ${core}${plant === undefined ? "" : `\n- **Planted:** ${plant.name}, SHA-256 ${plant.digest}`}
- **Bench:** ${bench}
- **Attempt:** ${number} at this core in this checkout${earlier.length === 0 ? "" : `. Before it: ${earlier.join(", ")}`}
- **Raw readings:** ${raw.file}, SHA-256 ${raw.digest}
- **Machine:** ${machineKind()}
- **Took:** ${Math.round(tookMs / 60_000)} minutes

${answer === undefined ? heads.other : heads.counts}
${sorted.map(answer === undefined ? timeOf : row).join("\n")}
`;
}
