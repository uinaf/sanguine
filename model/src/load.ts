import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { custom, function_, is, object, safeParse } from "valibot";

import type { Core, OpenCore } from "./core.ts";

const CoreModule = object({
  openCore: custom<(wrong?: string, attempt?: object) => Core>((value) => is(function_(), value)),
});

export const loadCore = async (file: string, wrong: string | undefined): Promise<OpenCore> => {
  const module = safeParse(CoreModule, await import(pathToFileURL(resolve(file)).href));

  if (!module.success) {
    throw new Error(`${file} does not export openCore`);
  }

  return (attempt) => module.output.openCore(wrong, attempt);
};
