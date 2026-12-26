import { ask as step, CoreTrapped } from "../../../packages/core/src/core.ts";

export {
  CoreTrapped,
  openCore,
  requireSameVersion,
  withWriters,
} from "../../../packages/core/src/core.ts";

const state = new URL(location.href).searchParams.get("state");
const stop = state === "before-cannot_load" ? 1 : state === "why-cannot_load" ? 4 : undefined;

export const ask: typeof step = (core, input) => {
  if (stop !== undefined && input.case === "load") {
    const { after, entries } = input.value;

    if (after < stop && after + entries.length >= stop) {
      throw new CoreTrapped(`planted stop at entry ${stop}`);
    }
  }

  return step(core, input);
};
