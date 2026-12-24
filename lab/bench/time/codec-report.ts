import type { Kept } from "./attempts.ts";
import { type Codec, type CodecAnswer, limitUs, machineThatCounts } from "./codec-judge.ts";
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

const digits = 2;
const show = (us: number): string => us.toFixed(digits);

const titles: Record<CodecAnswer, string> = {
  under: `Under ${limitUs} µs`,
  over: `Over ${limitUs} µs`,
  "cannot tell": "Cannot tell",
};

const heads = {
  counts: `| Edit | Middle block | Range | Within at worst | Over at best | Answer |
| --- | ---: | ---: | ---: | ---: | --- |`,
  other: `| Edit | Middle block | Range |
| --- | ---: | ---: |`,
};

const timeOf = ({ name, us, lowest, highest }: Codec): string =>
  `| ${name} | ${show(us)} µs | ${show(lowest)} to ${show(highest)} µs |`;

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
  const sorted = codecs.toSorted((one, other) => other.us - one.us);
  const [slowest] = sorted;

  const title =
    answer === undefined
      ? `No answer: this machine does not count. Only ${machineThatCounts} do`
      : titles[answer];

  return `**${title}.** The slowest edit is "${slowest?.name}": its messages take ${show(slowest?.us ?? Number.NaN)} µs in WebAssembly.${
    answer === "cannot tell"
      ? `\n\nRun it with nothing else on the machine, or with \`--blocks ${(slowest?.blocks ?? 0) * 2}\``
      : ""
  }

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
