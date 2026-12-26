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

const isEqual = <T>(one: T, other: T): boolean => JSON.stringify(one) === JSON.stringify(other);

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
  attempts: has("the note keeps every attempt") ? union(notes.attempts, [attempt]) : [attempt],
});

const withNote = (has: Has, state: State, note: Note): State => ({
  ...state,
  notes: arrive(has, state.notes, note),
  isTaken: false,
});

const isMarked = (has: Has, { storage, operator }: State): boolean =>
  storage.mark === (has("the mark names the attempt") ? operator.attempt : 1);

const problemOf = ({ operator }: State, point: Storage): RecoveryPromise | null => {
  if (!operator.isWaiting) {
    return "the canvas goes back when nobody waits for it";
  }

  if (!isEqual(point, operator.point)) {
    return "the canvas goes back to another point than the operator asked";
  }

  return operator.hasNewEdit ? "an edit that was saved during the restore goes away" : null;
};

const sendingOf = (phase: Phase): "not sent" | "on its way" | "stored" => {
  if (phase.tag === "marked") {
    return "not sent";
  }

  return phase.tag === "sent" && !phase.isStored ? "on its way" : "stored";
};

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
      isTaken: false,
      operator: { ...operator, wentBackTo: recovery.log.length },
    };

    const problem = problemOf(state, recovery);

    ways.push(
      step(
        "the object starts again and goes back",
        problem === null ? back : breaking(back, problem),
      ),
    );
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
            is: sendingOf(phase),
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
  const { operator } = state;

  if (!operator.isWaiting) {
    return state;
  }

  const isStill = has("a mark in the canvas goes away with the recovery") && isMarked(has, state);
  const saysBack = notes.attempts.includes(operator.attempt) && !isStill;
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
    isTaken: notes.count === state.notes.count,
  };

  if (state.isTaken) {
    return breaking(taken, "a note that was taken counts again");
  }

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

  const isKnown = has("the canvas keeps which note it took") || storage.taken === 0;

  if (phase.notes.count === storage.taken && isKnown) {
    return [step("the canvas opens", open(state, phase.notes))];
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
        ...withPhase(withNote(has, state, note), { ...phase, isStored: true }),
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
  state.late.flatMap((note, at) => {
    const isSecond = state.late.findIndex((other) => isEqual(other, note)) < at;

    return isSecond
      ? []
      : [
          step(`the late note of attempt ${note.attempt} is stored`, {
            ...withNote(has, state, note),
            late: state.late.filter((_, other) => other !== at),
          }),
        ];
  });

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
  const { old, storage, made, operator } = state;

  if (!old) {
    return [];
  }

  const { restore } = old;

  const steps: Array<Step<State>> = [
    step("the old instance ends", {
      ...state,
      old: null,
      late: restore?.is === "on its way" ? [...state.late, restore.note] : state.late,
    }),
  ];

  if (restore?.is === "not sent") {
    steps.push(
      step("the old instance sends its note", {
        ...state,
        old: { ...old, restore: { ...restore, is: "on its way" } },
      }),
    );
  }

  if (restore?.is === "on its way") {
    steps.push(
      step("the note of the old instance is stored", {
        ...withNote(has, state, restore.note),
        old: { ...old, restore: { ...restore, is: "stored" } },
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

  if (restore?.is === "stored") {
    steps.push(
      step("the old instance asks for the recovery", {
        ...state,
        old: null,
        recovery: restore.point,
      }),
    );
  }

  const isSame = old.history === storage.history;
  const isNext = old.head === storage.log.length;

  if (
    made.entries <= config.edits &&
    (isNext || !has("a commit compares the head")) &&
    (isSame || !has("a commit compares the history"))
  ) {
    const entry = made.entries + 1;

    const stored: State = {
      ...withStorage(state, { log: [...storage.log, entry] }),
      made: { ...made, entries: entry },
      old: { ...old, head: old.head + 1 },
      operator: {
        ...operator,
        hasNewEdit: operator.hasNewEdit || (operator.isWaiting && isMarked(has, state)),
      },
    };

    const problem = isSame
      ? "an edit is stored behind entries that it does not know"
      : "an edit from before the restore is stored after it";

    steps.push(
      step(
        "an edit of the old instance is stored",
        isSame && isNext ? stored : breaking(stored, problem),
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
