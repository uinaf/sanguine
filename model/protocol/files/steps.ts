import type { Step } from "../search.ts";
import { breaking, leave, store, withInstance, withStorage } from "./change.ts";
import type { Has } from "./change.ts";
import { entryIn, entryOf, fresh, has as isIn, instanceNames } from "./state.ts";
import type { Config, Entry, File, Instance, InstanceName, Reader, State } from "./state.ts";

type Steps = ReadonlyArray<Step<State>>;

const step = (name: string, next: State): Step<State> => ({ name, next });

/** The canvas gets entries, and the object sleeps, crashes or is replaced. */
export const objectSteps = (config: Config, state: State): Steps => {
  const { storage, now, old, backTo } = state;
  const steps: Array<Step<State>> = [];

  if (storage.entries.length < config.entries) {
    const entry: Entry = backTo === null ? 1 : 2;

    steps.push(
      step("an entry is stored", withStorage(state, { entries: [...storage.entries, entry] })),
    );
  }

  if (now.move || now.leftover !== null || now.remembered) {
    steps.push(step("the object starts again", { ...leave(state, now), now: fresh }));
  }

  if (old) {
    steps.push(step("the old instance ends", { ...leave(state, old), old: null }));
  } else {
    steps.push(
      step("a new instance starts beside the object", {
        ...state,
        now: fresh,
        old: {
          ...now,
          remembered: null,
          oldDisk: { history: storage.history, list: storage.list },
        },
      }),
    );
  }

  return steps;
};

export const moveSteps = (config: Config, has: Has, state: State): Steps => {
  const steps: Array<Step<State>> = [];
  const { storage, now } = state;
  const from = Math.max(storage.start, ...storage.list.map(({ to }) => to + 1));

  if (!now.move && state.written < config.files) {
    for (let to = from; to <= storage.entries.length; to += 1) {
      const entries = storage.entries.slice(from - 1, to).filter((entry) => entry !== null);
      const isUnique = has("a file name is never used twice");
      const name = isUnique ? `file ${state.written + 1}` : `the file from ${from}`;

      steps.push(
        step(`the object sends ${name} with entries ${from} to ${to}`, {
          ...withInstance(state, "the object", {
            move: {
              file: { name, from, entries },
              history: storage.history,
              state: "on its way",
            },
          }),
          written: state.written + 1,
        }),
      );
    }
  }

  for (const name of instanceNames) {
    const instance = name === "the object" ? now : state.old;

    if (instance?.move) {
      steps.push(...openMoveSteps(has, state, name, instance));
    }
  }

  for (const [at, file] of state.late.entries()) {
    const next = store({ ...state, late: state.late.filter((_, other) => other !== at) }, file);
    const text = `the store gets ${file.name} late, with entries from ${file.from}`;

    if (!steps.some((each) => each.name === text)) {
      steps.push(step(text, next));
    }
  }

  return [...steps, ...deleteSteps(has, state)];
};

const openMoveSteps = (has: Has, state: State, name: InstanceName, { move }: Instance): Steps => {
  if (!move) {
    return [];
  }

  const { file } = move;
  const steps: Array<Step<State>> = [];

  if (move.state === "on its way") {
    steps.push(
      step(
        `the store gets ${file.name} of ${name}`,
        withInstance(store(state, file), name, { move: { ...move, state: "stored" } }),
      ),
    );
  }

  if (move.state === "stored") {
    steps.push(
      step(
        `${name} hears that the store has ${file.name}`,
        withInstance(state, name, { move: { ...move, state: "confirmed" } }),
      ),
    );
  }

  if (move.state !== "confirmed" && has("the list names a file only when the store has it")) {
    return steps;
  }

  const isOther =
    move.history !== state.storage.history &&
    has("the step that names a file compares the history");

  if (name === "the old instance") {
    steps.push(
      step(`the storage refuses the old instance`, {
        ...leave(state, { ...fresh, move }),
        old: null,
      }),
    );
  } else if (isOther) {
    steps.push(step(`the object drops ${file.name}`, withInstance(state, name, { move: null })));
  } else {
    const range = { name: file.name, from: file.from, to: file.from + file.entries.length - 1 };
    const left = leave(state, { ...fresh, move });
    const isRemembered = !has("an entry goes only when the list in the storage has it");

    steps.push(
      step(
        `the object puts ${file.name} on the list`,
        withInstance(withStorage(left, { list: [...state.storage.list, range] }), name, {
          move: null,
          remembered: isRemembered ? range : null,
        }),
      ),
    );
  }

  return steps;
};

const deleteSteps = (has: Has, state: State): Steps => {
  const { storage, now } = state;

  const isGoing = (position: number): boolean => {
    if (now.remembered && isIn(now.remembered, position)) {
      return true;
    }

    const isEarly =
      !has("the list names a file before its entries go") &&
      now.move?.state === "confirmed" &&
      entryIn(now.move.file, position) !== undefined;

    return isEarly || storage.list.some((range) => isIn(range, position));
  };

  const at = storage.entries.findIndex((entry, index) => entry !== null && isGoing(index + 1));

  return at === -1
    ? []
    : [
        step(
          `the object deletes entry ${at + 1}`,
          withStorage(state, {
            entries: storage.entries.map((entry, index) => (index === at ? null : entry)),
          }),
        ),
      ];
};

/** A file that nobody names any more goes, in two steps: the look, and then the deletion. */
export const leftoverSteps = (config: Config, has: Has, state: State): Steps => {
  const { storage, backup } = state;
  const steps: Array<Step<State>> = [];
  const [first] = storage.list;

  if (config.has.start && first) {
    steps.push(
      step(
        `the start of the log moves past ${first.name}`,
        withStorage(state, { start: first.to + 1, list: storage.list.slice(1) }),
      ),
    );
  }

  const isKept = has("a file stays while a backup can name it");
  const isSpared = has("a file stays while its move is open");

  for (const name of instanceNames) {
    const instance = name === "the object" ? state.now : state.old;

    const gone = instance?.leftover ?? null;

    if (gone !== null) {
      steps.push(
        step(`${name} deletes ${gone}`, {
          ...withInstance(state, name, { leftover: null }),
          store: state.store.filter((file) => file.name !== gone),
        }),
      );
    } else if (
      instance &&
      (name === "the object" || !has("who deletes a file checks after the look"))
    ) {
      const { list } = instance.oldDisk ?? storage;

      for (const file of state.store) {
        const isNamed =
          list.some((range) => range.name === file.name) ||
          (isSpared && instance.move?.file.name === file.name) ||
          (isKept && backup?.list.some((range) => range.name === file.name) === true);

        if (!isNamed) {
          steps.push(
            step(
              `${name} sees that nobody names ${file.name}`,
              withInstance(state, name, { leftover: file.name }),
            ),
          );
        }
      }
    }
  }

  return steps;
};

export const restoreSteps = (config: Config, has: Has, state: State): Steps => {
  const { storage, backup, hadBackup, backTo } = state;
  const steps: Array<Step<State>> = [];

  if (config.has.backup && !hadBackup && backTo === null) {
    steps.push(step("a backup is made", { ...state, backup: storage, hadBackup: true }));
  }

  if (backup) {
    steps.push(step("the backup is too old", { ...state, backup: null }));
  }

  if (backup && backTo === null) {
    const isOneStep = has("a restore and its new history are one step");
    const left = leave(state, state.now);

    steps.push(
      step("the backup comes back", {
        ...left,
        storage: { ...backup, history: isOneStep ? 2 : 1 },
        backTo: backup.entries.length,
        now: fresh,
      }),
    );
  }

  if (backTo !== null && storage.history === 1) {
    steps.push(step("the object gets the new history", withStorage(state, { history: 2 })));
  }

  if (config.has.back && backTo === null) {
    for (let to = storage.start; to < storage.entries.length; to += 1) {
      const list = storage.list
        .filter(({ from }) => from <= to)
        .map((range) => ({ ...range, to: Math.min(range.to, to) }));

      steps.push(
        step(`the operator goes back to entry ${to}`, {
          ...withStorage(state, {
            history: 2,
            entries: storage.entries.slice(0, to),
            list: has("going back shortens the list") ? list : storage.list,
          }),
          backTo: to,
        }),
      );
    }
  }

  return steps;
};

export const readerSteps = (config: Config, has: Has, state: State): Steps => {
  const { reader, storage, old } = state;

  if (!config.has.reader) {
    return [];
  }

  const withReader = (change: Partial<Reader>): State => ({
    ...state,
    reader: { ...reader, ...change },
  });

  const get = (entry: Entry): State => {
    const next = withReader({ next: reader.next + 1, file: null, hasSeenList: false });

    return entry === entryOf(reader.history, state.backTo, reader.next)
      ? next
      : breaking(next, "a reader gets an entry of another history");
  };

  if (reader.file !== null) {
    const file: File | undefined = state.store.find(({ name }) => name === reader.file);
    const entry = file && entryIn(file, reader.next);

    if (entry !== undefined) {
      return [step(`the reader gets entry ${reader.next} from ${reader.file}`, get(entry))];
    }

    const again = withReader({ file: null });

    return [
      step(
        `the reader does not find ${reader.file}`,
        has("a missing file is asked for again") ? again : breaking(again, "a reader finds a hole"),
      ),
    ];
  }

  const steps: Array<Step<State>> = [];

  if (old?.oldDisk?.history === reader.history && !has("who reads for others is current")) {
    const range = old.oldDisk.list.find((each) => isIn(each, reader.next));

    if (range) {
      steps.push(
        step(
          `the old instance sends the reader to ${range.name}`,
          withReader({ file: range.name }),
        ),
      );
    }
  }

  if (reader.history !== storage.history) {
    const next = Math.min(reader.next, (state.backTo ?? 0) + 1);

    return [
      ...steps,
      step(
        "the reader hears of the restore",
        withReader({ history: storage.history, next, hasSeenList: false }),
      ),
    ];
  }

  if (reader.next < storage.start) {
    return [
      ...steps,
      step(
        `the reader hears that the log starts at ${storage.start}`,
        withReader({ next: storage.start, hasSeenList: false }),
      ),
    ];
  }

  if (reader.next > storage.entries.length) {
    return steps;
  }

  const range = storage.list.find((each) => isIn(each, reader.next));

  if (range && !reader.hasSeenList) {
    return [
      ...steps,
      step(`the object sends the reader to ${range.name}`, withReader({ file: range.name })),
    ];
  }

  if (!reader.hasSeenList && !has("a read takes the list and the entries from one moment")) {
    return [
      ...steps,
      step(`the list does not have entry ${reader.next}`, withReader({ hasSeenList: true })),
    ];
  }

  const entry = storage.entries[reader.next - 1] ?? null;

  return [
    ...steps,
    entry === null
      ? step(
          `the reader does not find entry ${reader.next}`,
          breaking(state, "a reader finds a hole"),
        )
      : step(`the reader gets entry ${reader.next}`, get(entry)),
  ];
};
