import { readFile } from "node:fs/promises";

import { readBuilt } from "../../../tools/built.ts";
import { CouldNotRun } from "../../../tools/exit.ts";

type Cores = {
  readonly given?: string | undefined;
  readonly planted?: string | undefined;
};

const readFrom = (file: string): Promise<Buffer<ArrayBuffer>> =>
  readFile(file).catch((cause: unknown) => {
    throw new CouldNotRun(`there is no core at ${file}`, { cause });
  });

/** Opens the core of this checkout, and refuses an old build. Says so when it takes another file. */
export async function openModule({ given, planted }: Cores = {}): Promise<WebAssembly.Module> {
  const chosen = given ?? (planted === undefined ? process.env["SANGUINE_CORE"] : undefined);

  if (chosen !== undefined) {
    process.stderr.write(
      `${given === undefined ? "SANGUINE_CORE" : "--core"}: the stories run on ${chosen}, not on the core of the code\n`,
    );
  }

  const file = chosen ?? planted;
  const bytes = await (file === undefined ? readBuilt("core") : readFrom(file));

  return WebAssembly.compile(bytes).catch((cause: unknown) => {
    throw new CouldNotRun(`${file ?? "the built file"} is not a core`, { cause });
  });
}
