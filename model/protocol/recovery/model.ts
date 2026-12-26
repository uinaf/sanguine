import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { startOf } from "./state.ts";
import type { Config, Guard, RecoveryPromise, State } from "./state.ts";
import { stepsOf } from "./steps.ts";

/** One object on Cloudflare that goes back to an earlier moment, and another one that keeps a note of it. */
export const recoveryModel = (
  config: Config,
  watched: ReadonlyArray<RecoveryPromise> | null = null,
): Model<State> => {
  const has = (guard: Guard) => !config.without.has(guard);

  return {
    start: startOf,
    steps: (state) => stepsOf(config, has, state),
    broken: ({ broken }) =>
      broken !== null && (watched === null || watched.includes(broken)) ? [broken] : [],
    isDone: () => true,
    openBook,
  };
};

const openBook = (): Book<State> => {
  const disks = new Register<Pick<State, "storage" | "kept" | "recovery">>();
  const instances = new Register<Pick<State, "phase" | "old">>();
  const places = new Register<Pick<State, "notes" | "isTaken" | "late">>();
  const people = new Register<Pick<State, "operator" | "reader" | "made" | "broken">>();

  return {
    write: ({
      storage,
      kept,
      recovery,
      phase,
      old,
      notes,
      isTaken,
      late,
      operator,
      reader,
      made,
      broken,
    }) =>
      pack(
        disks.numberOf({ storage, kept, recovery }),
        instances.numberOf({ phase, old }),
        places.numberOf({ notes, isTaken, late }),
        people.numberOf({ operator, reader, made, broken }),
      ),
    read: (key) => ({
      ...disks.valueOf(unpack(key, 0)),
      ...instances.valueOf(unpack(key, 1)),
      ...places.valueOf(unpack(key, 2)),
      ...people.valueOf(unpack(key, 3)),
    }),
  };
};
