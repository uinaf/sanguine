import { relative } from "node:path";

type Setting = {
  readonly real: boolean;
  readonly lenient: boolean;
  readonly break?: ReadonlyArray<string> | undefined;
  readonly core?: string | undefined;
};

const near = (file: string): string => relative(process.cwd(), file);

/** The command that plays a story again as it was played. A token goes behind it. */
export function commandFor({ real, lenient, break: patches = [], core }: Setting): string {
  return [
    "node lab/sim/main.ts",
    ...patches.map((patch) => `--break ${near(patch)}`),
    ...(core === undefined ? [] : [`--core ${near(core)}`]),
    ...(real ? ["--real"] : []),
    ...(lenient ? ["--lenient"] : []),
    "--replay",
  ].join(" ");
}
