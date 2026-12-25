import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { custom, function_, is, object, safeParse } from "valibot";

import type { OpenCore } from "./core.ts";

const CoreModule = object({
  openCore: custom<OpenCore>((value) => is(function_(), value)),
});

export const loadCore = async (file: string): Promise<OpenCore> => {
  const module = safeParse(CoreModule, await import(pathToFileURL(resolve(file)).href));

  if (!module.success) {
    throw new Error(`${file} does not export openCore`);
  }

  return module.output.openCore;
};
