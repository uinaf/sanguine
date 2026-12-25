import { entryIn, has } from "./state.ts";
import type { File, FilesPromise, Guard, Instance, InstanceName, State, Storage } from "./state.ts";

export type Has = (guard: Guard) => boolean;

export const withStorage = (state: State, change: Partial<Storage>): State => ({
  ...state,
  storage: { ...state.storage, ...change },
});

export const withInstance = (
  state: State,
  name: InstanceName,
  change: Partial<Instance>,
): State => {
  if (name === "the object") {
    return { ...state, now: { ...state.now, ...change } };
  }

  return state.old ? { ...state, old: { ...state.old, ...change } } : state;
};

export const breaking = (state: State, broken: FilesPromise): State => ({ ...state, broken });

/** A file with the same name takes the place of the earlier one. */
export const store = (state: State, file: File): State => ({
  ...state,
  store: [...state.store.filter(({ name }) => name !== file.name), file].toSorted((one, other) =>
    one.name.localeCompare(other.name),
  ),
});

/** Nobody waits for its file any more, but the file can still arrive. */
export const leave = (state: State, { move }: Instance): State =>
  move?.state === "on its way" ? { ...state, late: [...state.late, move.file] } : state;

/** What is wrong with the log as the object has it now. */
export const problemOf = ({ storage, backTo, store: files }: State): FilesPromise | null => {
  const { start, entries, list } = storage;

  for (const [at, entry] of entries.entries()) {
    const position = at + 1;

    if (position >= start) {
      const name = list.find((range) => has(range, position))?.name;
      const file = files.find((each) => each.name === name);
      const inFile = file && entryIn(file, position);
      const right = backTo !== null && position > backTo ? 2 : 1;

      if (name === undefined ? entry === null : inFile === undefined) {
        return "an entry is nowhere";
      }

      if ((name === undefined ? entry : inFile) !== right || (entry !== null && entry !== right)) {
        return "an entry is not the one that was stored";
      }
    }
  }

  return null;
};
