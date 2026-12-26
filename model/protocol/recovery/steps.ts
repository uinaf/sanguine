import type { Step } from "../search.ts";
import { first, union } from "./state.ts";
import type {
  Config,
  Guard,
  Note,
  Notes,
  Old,
  Phase,
  RecoveryPromise,
  State,
  Storage,
} from "./state.ts";

type Has = (guard: Guard) => boolean;

type Steps = ReadonlyArray<Step<State>>;

const step = (name: string, next: State): Step<State> => ({ name, next });

const withStorage = (state: State, change: Partial<Storage>): State => ({
  ...state,
  storage: { ...state.storage, ...change },
});

const withPhase = (state: State, phase: Phase): State => ({ ...state, phase });

const breaking = (state: State, broken: RecoveryPromise): State => ({ ...state, broken });

const isMiddle = ({ tag }: Phase): boolean =>
  tag === "marked" || tag === "sent" || tag === "noted" || tag === "asked";

const leave = (state: State): State =>
  state.phase.tag === "sent" && !state.phase.isStored
    ? { ...state, late: [...state.late, state.phase.note] }
    : state;

const noteOf = ({ operator, storage }: State): Note => ({
  attempt: operator.attempt,
  ids: union(storage.earlier, [storage.history]),
});

const arrive = (has: Has, notes: Notes, { attempt, ids }: Note): Notes => ({
  count: has("the count of the notes only grows") ? notes.count + 1 : attempt,
  ids: has("the note keeps every history id") ? union(notes.ids, ids) : [],
  attempts: union(notes.attempts, [attempt]),
});

const startSteps = (config: Config, has: Has, state: State): Steps => {
  const { recovery, operator, storage, phase } = state;
  const ended = withPhase(leave(state), { tag: "closed" });

  const ways: Array<Step<State>> = [
    step("the object starts again", {
      ...ended,
      recovery: has("a recovery comes at the next start or never") ? null : recovery,
    }),
  ];

  if (recovery) {
    const back: State = {
      ...ended,
      storage: recovery,
      recovery: null,
      operator: { ...operator, wentBackTo: recovery.log.length },
    };

    if (!operator.isWaiting) {
      ways.push(
        step(
          "the object starts again and goes back",
          breaking(back, "the canvas goes back when nobody waits for it"),
        ),
      );
    } else if (operator.hasNewEdit) {
      ways.push(
        step(
          "the object starts again and goes back",
          breaking(back, "an edit that was saved during the restore goes away"),
        ),
      );
    } else {
      ways.push(step("the object starts again and goes back", back));
    }
  }

  if (!config.has.old || state.old || phase.tag === "closed") {
    return ways;
  }

  const old: Old = {
    history: storage.history,
    head: storage.log.length,
    restore:
      operator.point && isMiddle(phase)
        ? {
            note: phase.tag === "sent" ? phase.note : noteOf(state),
            isStored:
              phase.tag === "noted" ||
              phase.tag === "asked" ||
              (phase.tag === "sent" && phase.isStored),
            point: operator.point,
          }
        : null,
    isPast: false,
  };

  return [
    ...ways,
    ...ways.map(({ name, next }) =>
      step(`${name}, and the old instance still runs`, { ...next, late: state.late, old }),
    ),
  ];
};

const write = (state: State): State =>
  state.old ? { ...state, old: { ...state.old, isPast: true } } : state;

const answerTo = (has: Has, state: State, notes: Notes): State => {
  const { operator, storage } = state;

  if (!operator.isWaiting) {
    return state;
  }

  const isMarked =
    has("a mark in the canvas goes away with the recovery") &&
    storage.mark === (has("the mark names the attempt") ? operator.attempt : 1);

  const saysBack = notes.attempts.includes(operator.attempt) && !isMarked;
  const wentBack = operator.wentBackTo !== null;

  const answered: State = {
    ...withStorage(state, has("the mark names the attempt") ? {} : { mark: 0 }),
    operator: { ...operator, isWaiting: false, point: null, wentBackTo: null, hasNewEdit: false },
  };

  if (saysBack === wentBack) {
    return answered;
  }

  return breaking(
    answered,
    saysBack
      ? "the operator hears that the canvas went back, and it did not"
      : "the operator hears that nothing changed, and the canvas went back",
  );
};

const withNewHistory = (state: State, notes: Notes): State => {
  const { storage, made, operator } = state;
  const history = made.histories + 1;

  const taken: State = {
    ...withStorage(state, {
      history,
      earlier: union(storage.earlier, [storage.history], notes.ids),
      taken: notes.count,
    }),
    made: { ...made, histories: history },
  };

  return operator.wentBackTo !== null && storage.log.length > operator.wentBackTo
    ? breaking(taken, "the canvas goes further than the operator asked")
    : taken;
};

const openSteps = (has: Has, state: State): Steps => {
  const { phase, storage, notes } = state;

  if (phase.tag === "closed") {
    return [
      step("the canvas hears the note", withPhase(state, { tag: "knows the note", notes })),
      ...(has("the canvas is closed until it knows the note")
        ? []
        : [step("the canvas opens without the note", write(withPhase(state, { tag: "open" })))]),
    ];
  }

  const open = (from: State, heard: Notes): State =>
    answerTo(has, write(withPhase(from, { tag: "open" })), heard);

  if (phase.tag === "took half") {
    return [
      step(
        "the canvas stores the new history",
        open(withNewHistory(state, phase.notes), phase.notes),
      ),
    ];
  }

  if (phase.tag !== "knows the note") {
    return [];
  }

  if (phase.notes.count === storage.taken) {
    return has("the canvas keeps which note it took") || storage.taken === 0
      ? [step("the canvas opens", open(state, phase.notes))]
      : [step("the canvas takes the note", breaking(state, "a note that was taken counts again"))];
  }

  return has("taking a note is one step")
    ? [step("the canvas takes the note", open(withNewHistory(state, phase.notes), phase.notes))]
    : [
        step(
          "the canvas stores that it took the note",
          write(
            withPhase(withStorage(state, { taken: phase.notes.count }), {
              tag: "took half",
              notes: phase.notes,
            }),
          ),
        ),
      ];
};

const operatorSteps = (config: Config, state: State): Steps => {
  const { operator, phase, kept } = state;

  const steps: Array<Step<State>> = [];

  if (config.has.later && !kept) {
    steps.push(step("this moment is a later point", { ...state, kept: state.storage }));
  }

  if (operator.isWaiting || operator.attempt === config.attempts || phase.tag !== "open") {
    return steps;
  }

  const ask = (name: string, point: Storage): Step<State> =>
    step(name, {
      ...state,
      operator: {
        attempt: operator.attempt + 1,
        isWaiting: true,
        point,
        wentBackTo: null,
        hasNewEdit: false,
      },
    });

  steps.push(ask("the operator asks for the first point", first));

  if (kept) {
    steps.push(ask("the operator asks for the later point", kept));
  }

  return steps;
};

const restoreSteps = (config: Config, has: Has, state: State): Steps => {
  const { phase, operator } = state;
  const { attempt, point } = operator;

  if (!operator.isWaiting || !point) {
    return [];
  }

  if (phase.tag === "open") {
    const mark = has("the mark names the attempt") ? attempt : 1;

    return [
      step(
        "the canvas stores the mark",
        withPhase(withStorage(state, { mark }), { tag: "marked" }),
      ),
    ];
  }

  const recover = step("the canvas asks for the recovery", {
    ...withPhase(leave(state), { tag: "asked" }),
    recovery: point,
  });

  if (phase.tag === "marked") {
    return [
      step(
        "the canvas sends the note",
        withPhase(state, { tag: "sent", note: noteOf(state), isStored: false, sends: 1 }),
      ),
    ];
  }

  if (phase.tag === "noted") {
    return [recover];
  }

  if (phase.tag !== "sent") {
    return [];
  }

  const { note, isStored, sends } = phase;
  const steps: Array<Step<State>> = [];

  if (isStored) {
    steps.push(
      step("the canvas hears that the note is stored", withPhase(state, { tag: "noted" })),
    );
  } else {
    steps.push(
      step("the note is stored", {
        ...withPhase(state, { ...phase, isStored: true }),
        notes: arrive(has, state.notes, note),
      }),
    );
  }

  if (sends < config.sends) {
    steps.push(
      step(
        "no answer comes, and the canvas sends the note again",
        withPhase(leave(state), { tag: "sent", note, isStored: false, sends: sends + 1 }),
      ),
    );
  }

  steps.push(
    step("no answer comes, and the canvas gives up", {
      ...withPhase(leave(state), { tag: "open" }),
      operator: { ...operator, isWaiting: false, point: null, hasNewEdit: false },
    }),
  );

  if (!has("the note is stored before the recovery is asked for")) {
    steps.push(recover);
  }

  return steps;
};

const lateSteps = (has: Has, state: State): Steps =>
  state.late.map((note, at) =>
    step(`the late note of attempt ${note.attempt} is stored`, {
      ...state,
      notes: arrive(has, state.notes, note),
      late: state.late.filter((_, other) => other !== at),
    }),
  );

const editSteps = (config: Config, has: Has, state: State): Steps => {
  const { phase, storage, made, operator } = state;

  if (made.entries > config.edits) {
    return [];
  }

  const isClosing = isMiddle(phase);

  if (phase.tag !== "open" && !(isClosing && !has("the canvas takes no edits from the mark on"))) {
    return [];
  }

  const entry = made.entries + 1;

  return [
    step("an edit is saved", {
      ...withStorage(state, { log: [...storage.log, entry] }),
      made: { ...made, entries: entry },
      operator: { ...operator, hasNewEdit: operator.hasNewEdit || isClosing },
    }),
  ];
};

const oldSteps = (config: Config, has: Has, state: State): Steps => {
  const { old, storage, made } = state;

  if (!old) {
    return [];
  }

  const { restore } = old;
  const isOnItsWay = restore !== null && !restore.isStored;

  const steps: Array<Step<State>> = [
    step("the old instance ends", {
      ...state,
      old: null,
      late: isOnItsWay ? [...state.late, restore.note] : state.late,
    }),
  ];

  if (isOnItsWay) {
    steps.push(
      step("the note of the old instance is stored", {
        ...state,
        notes: arrive(has, state.notes, restore.note),
        old: { ...old, restore: { ...restore, isStored: true } },
      }),
    );
  }

  const isRefused = has(
    old.isPast
      ? "an old instance stores nothing after the first write of the new one"
      : "an old instance stores nothing before the first write of the new one",
  );

  if (isRefused) {
    return steps;
  }

  if (restore?.isStored) {
    steps.push(
      step("the old instance asks for the recovery", {
        ...state,
        old: null,
        recovery: restore.point,
      }),
    );
  }

  const isSame = old.history === storage.history;

  if (
    made.entries <= config.edits &&
    old.head === storage.log.length &&
    (isSame || !has("a commit compares the history"))
  ) {
    const entry = made.entries + 1;

    const stored: State = {
      ...withStorage(state, { log: [...storage.log, entry] }),
      made: { ...made, entries: entry },
      old: { ...old, head: old.head + 1 },
    };

    steps.push(
      step(
        "an edit of the old instance is stored",
        isSame ? stored : breaking(stored, "an edit from before the restore is stored after it"),
      ),
    );
  }

  return steps;
};

const readerSteps = (state: State): Steps => {
  const { reader, storage, phase } = state;

  if (phase.tag !== "open" && !isMiddle(phase)) {
    return [];
  }

  const next: State = { ...state, reader: { history: storage.history, seen: storage.log } };

  if (reader.history !== storage.history) {
    return [
      step(
        "somebody reads, and goes to the new history",
        storage.earlier.includes(reader.history)
          ? next
          : breaking(state, "a reader does not find its history"),
      ),
    ];
  }

  if (reader.seen.some((entry, at) => storage.log[at] !== entry)) {
    return [step("somebody reads", breaking(state, "one history id has two logs"))];
  }

  return reader.seen.length === storage.log.length ? [] : [step("somebody reads", next)];
};

export const stepsOf = (config: Config, has: Has, state: State): Steps => [
  ...startSteps(config, has, state),
  ...openSteps(has, state),
  ...operatorSteps(config, state),
  ...restoreSteps(config, has, state),
  ...lateSteps(has, state),
  ...editSteps(config, has, state),
  ...oldSteps(config, has, state),
  ...readerSteps(state),
];
