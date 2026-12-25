import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { problemOf } from "./change.ts";
import { startOf } from "./state.ts";
import type { Config, FilesPromise, Guard, Instance, State } from "./state.ts";
import { leftoverSteps, moveSteps, objectSteps, readerSteps, restoreSteps } from "./steps.ts";

/** One object that moves its old entries to files, a store for them, and somebody who reads. */
export const filesModel = (
  config: Config,
  watched: ReadonlyArray<FilesPromise> | null = null,
): Model<State> => {
  const has = (guard: Guard) => !config.without.has(guard);

  return {
    start: startOf,
    steps: (state) => [
      ...objectSteps(config, state),
      ...moveSteps(config, has, state),
      ...leftoverSteps(config, has, state),
      ...restoreSteps(config, has, state),
      ...readerSteps(config, has, state),
    ],
    broken: (state) => {
      const problems = [state.broken, problemOf(state)].filter((problem) => problem !== null);

      return problems.filter((problem) => watched === null || watched.includes(problem));
    },
    isDone: () => true,
    openBook,
  };
};

const openBook = (): Book<State> => {
  const disks = new Register<Pick<State, "storage" | "backup" | "backTo" | "hadBackup">>();
  const instances = new Register<Instance | null>();
  const stores = new Register<Pick<State, "store" | "late" | "written">>();
  const readers = new Register<Pick<State, "reader" | "broken">>();

  return {
    write: ({
      storage,
      backup,
      backTo,
      hadBackup,
      now,
      old,
      store,
      late,
      written,
      reader,
      broken,
    }) =>
      pack(
        disks.numberOf({ storage, backup, backTo, hadBackup }),
        instances.numberOf(now),
        instances.numberOf(old),
        stores.numberOf({ store, late, written }),
        readers.numberOf({ reader, broken }),
      ),
    read: (key) => {
      const now = instances.valueOf(unpack(key, 1));

      if (!now) {
        throw new Error("the object is never without an instance");
      }

      return {
        ...disks.valueOf(unpack(key, 0)),
        now,
        old: instances.valueOf(unpack(key, 2)),
        ...stores.valueOf(unpack(key, 3)),
        ...readers.valueOf(unpack(key, 4)),
      };
    },
  };
};
