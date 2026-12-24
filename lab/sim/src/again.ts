import { join, relative } from "node:path";

const main = join(import.meta.dirname, "../main.ts");

export const usualPatience = "60";

type Setting = {
  readonly real: boolean;
  readonly lenient: boolean;
  readonly patience: string;
  readonly break?: ReadonlyArray<string> | undefined;
  readonly core?: string | undefined;
};

const near = (file: string): string => relative(process.cwd(), file);

const quote = (word: string): string =>
  /^[\w./:=@%+-]+$/u.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/** The command that plays a story again as it was played, from the same folder. */
export function commandFor(
  { real, lenient, patience, break: patches = [], core }: Setting,
  token: string,
): string {
  return [
    ...["node", near(main)],
    ...patches.flatMap((patch) => ["--break", near(patch)]),
    ...(core === undefined ? [] : ["--core", near(core)]),
    ...(real ? ["--real"] : []),
    ...(lenient ? ["--lenient"] : []),
    ...(patience === usualPatience ? [] : ["--patience", patience]),
    ...["--replay", token],
  ]
    .map(quote)
    .join(" ");
}
