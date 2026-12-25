import type { Step } from "../search.ts";
import {
  becomeOld,
  breaking,
  end,
  start,
  withAnn,
  withInstance,
  withStorage,
  withVic,
} from "./change.ts";
import type { Has } from "./change.ts";
import { instanceNames, instanceOf, timerOf } from "./state.ts";
import type { Config, Instance, InstanceName, State } from "./state.ts";

type Steps = ReadonlyArray<Step<State>>;

const step = (name: string, next: State): Step<State> => ({ name, next });

const hasWork = ({ vic, storage }: State, { edit, removal }: Instance): boolean =>
  (edit === "waits" && storage.wait > 0) || (removal === "stored here" && vic.removal === "stored");

const isBusy = ({ storage }: State, { edit, answer }: Instance): boolean =>
  edit === "sent" || answer !== null || (edit === "waits" && storage.wait === 0);

/** Nothing happens and nothing waits, but something still keeps the object awake. */
export const isKeptAwakeByNothing = (has: Has, state: State): boolean =>
  state.now !== null &&
  !has("nothing else keeps the object awake") &&
  !isBusy(state, state.now) &&
  !hasWork(state, state.now);

/** The object starts, sleeps and crashes, and another instance can start while it still runs. */
export const lifeSteps = (config: Config, has: Has, state: State): Steps => {
  const { now, old } = state;
  const steps: Array<Step<State>> = [];

  if (old) {
    steps.push(step("the old instance ends", end(state, "the old instance")));
  }

  if (!now) {
    return [...steps, step("the object starts", start(config, has, state))];
  }

  steps.push(step("the object crashes", end(state, "the object")));

  if (!old && config.has.old) {
    steps.push(
      step("a new instance starts beside the object", start(config, has, becomeOld(state))),
    );
  }

  const isAwake =
    !has("nothing else keeps the object awake") ||
    (hasWork(state, now) && has("work that waits keeps the object awake"));

  if (!isBusy(state, now) && !isAwake) {
    const asleep: State = { ...state, now: null };

    steps.push(
      step(
        "the object sleeps",
        now.edit === "waits"
          ? breaking(asleep, "an edit is forgotten in a sleep, and nobody sends it again")
          : asleep,
      ),
    );
  }

  return steps;
};

export const instanceSteps = (config: Config, has: Has, state: State): Steps =>
  instanceNames.flatMap((name) => {
    const instance = instanceOf(state, name);

    return instance
      ? [
          ...checkSteps(config, has, state, name, instance),
          ...agentSteps(config, has, state, name, instance),
          ...holdSteps(config, has, state, name, instance),
          ...sendSteps(config, has, state, name, instance),
        ]
      : [];
  });

const checkSteps = (
  config: Config,
  has: Has,
  state: State,
  name: InstanceName,
  { check, answer, history }: Instance,
): Steps => {
  if (!answer) {
    if (check.left === config.check && check.missed === 0) {
      return [];
    }

    const isNewest = name === "the object" || !has("a check is more than a plain read");
    const isSame = history === state.storage.history || !has("a check compares the history");

    return [
      step(
        `${name} asks the storage if it is current`,
        withInstance(state, name, {
          answer: { ...timerOf(config.check), isCurrent: isNewest && isSame },
        }),
      ),
    ];
  }

  if (!answer.isCurrent) {
    return [step(`${name} hears that it is not current`, end(state, name))];
  }

  const { left, missed } = has("a check counts from its question")
    ? answer
    : timerOf(config.check);

  return [
    step(
      `${name} hears that it is current`,
      withInstance(state, name, {
        check: left >= check.left ? { left, missed } : check,
        answer: null,
      }),
    ),
  ];
};

const agentSteps = (
  config: Config,
  has: Has,
  state: State,
  name: InstanceName,
  { edit, hold, history }: Instance,
): Steps => {
  if (!config.has.ann && !config.has.restore) {
    return [];
  }

  const isNewest = name === "the object";

  if (edit === "none") {
    return [
      step(`an agent's edit reaches ${name}`, withInstance(state, name, { edit: "waits" })),
    ];
  }

  if (edit === "waits") {
    return isNewest && state.storage.wait > 0
      ? []
      : [
          step(
            `${name} decides the agent's edit`,
            withInstance(state, name, { edit: hold > 0 ? "none" : "sent" }),
          ),
        ];
  }

  const isRefused =
    (!isNewest && has("the storage refuses an old instance")) ||
    (history !== state.storage.history && has("a commit compares the history"));

  if (isRefused) {
    return [step(`the storage refuses the edit of ${name}`, end(state, name))];
  }

  const stored = withInstance(state, name, { edit: "none" });
  const text = `the storage gets the edit of ${name}`;

  if (state.ann.belief.left > 0) {
    return [step(text, breaking(stored, "an agent overwrites a held card"))];
  }

  if (!isNewest) {
    return [step(text, breaking(stored, "an old instance stores an edit"))];
  }

  return [
    step(
      text,
      history === state.storage.history
        ? stored
        : breaking(stored, "an edit from before a restore is stored after it"),
    ),
  ];
};

const holdSteps = (
  config: Config,
  has: Has,
  state: State,
  name: InstanceName,
  { check, edit, end: stored }: Instance,
): Steps => {
  const { question } = state.ann;

  if (question?.to !== name || check.left === 0 || edit === "sent") {
    return [];
  }

  const granted = has("a hold ends before the check runs out")
    ? Math.min(config.hold, check.left)
    : config.hold;

  const needsStore =
    config.has.storedEnd &&
    has("a hold stays within its stored end") &&
    stored.left < granted + config.margin;

  if (needsStore) {
    const left = config.hold + config.margin + 1;

    return [
      name === "the object"
        ? step(
            `${name} stores until when a hold can exist`,
            withStorage(withInstance(state, name, { end: timerOf(left) }), { end: left }),
          )
        : step(`the storage refuses the hold of ${name}`, end(state, name)),
    ];
  }

  const left = granted - question.age;

  return [
    step(
      `${name} answers Ann's question`,
      withAnn(withInstance(state, name, { hold: granted + config.margin }), {
        question: null,
        grant: left > 0 ? timerOf(left) : null,
      }),
    ),
  ];
};

/** Only what breaks a promise is a step here. */
const sendSteps = (
  config: Config,
  has: Has,
  state: State,
  name: InstanceName,
  { check, removal, history }: Instance,
): Steps => {
  const { vic, storage } = state;

  if (check.left === 0 && has("an instance without a check is quiet")) {
    return [];
  }

  const steps: Array<Step<State>> = [];

  if (name === "the old instance" && storage.sinceStart === 0) {
    steps.push(
      step(
        `${name} sends`,
        breaking(state, "an old instance still sends when its time is over"),
      ),
    );
  }

  const isEnded = config.has.pass && vic.pass === 0;

  if (
    vic.at !== name ||
    removal !== "unknown" ||
    (isEnded && has("each message looks at the end of the pass"))
  ) {
    return steps;
  }

  const send = (broken: Parameters<typeof breaking>[1]): Steps => [
    ...steps,
    step(`${name} sends to Vic`, breaking(state, broken)),
  ];

  if (name === "the object" && vic.removal !== "none") {
    return send("a removed person gets something from an instance that started after the removal");
  }

  if (vic.removal === "returned") {
    return send("a removed person gets something after the removal returned");
  }

  if (isEnded) {
    return send("a person gets something after the end of the pass");
  }

  if (history > vic.history) {
    return send("a pass from before a restore still counts");
  }

  return history < storage.history && storage.sinceRestore === 0
    ? send("the old history still goes out when its time is over")
    : steps;
};

export const annSteps = (config: Config, state: State): Steps => {
  const { ann } = state;

  if (!config.has.ann) {
    return [];
  }

  const steps: Array<Step<State>> = [];

  if (ann.at === "nowhere") {
    if (state.now) {
      steps.push(step("Ann connects", withAnn(state, { at: "the object" })));
    }
  } else {
    steps.push(step("Ann loses the connection", withAnn(state, { at: "nowhere" })));

    if (!ann.question && !ann.grant) {
      steps.push(
        step("Ann asks for a hold", withAnn(state, { question: { to: ann.at, age: 0 } })),
      );
    }
  }

  if (ann.grant) {
    steps.push(
      step(
        "Ann hears that the hold is granted",
        withAnn(state, {
          grant: null,
          belief: ann.grant.left >= ann.belief.left ? ann.grant : ann.belief,
        }),
      ),
    );
  }

  return steps;
};

export const vicSteps = (config: Config, has: Has, state: State): Steps => {
  const { vic, now, storage } = state;

  if (!config.has.removal && !config.has.pass && !config.has.restore) {
    return [];
  }

  if (vic.at !== "nowhere") {
    const lost = step("Vic loses the connection", withVic(state, { at: "nowhere" }));

    return [lost, ...removalSteps(config, has, state)];
  }

  const isWelcome =
    now?.removal === "unknown" &&
    now.check.left > 0 &&
    vic.history === now.history &&
    vic.removal === "none" &&
    !(config.has.pass && vic.pass === 0) &&
    storage.history === now.history;

  return [
    ...(isWelcome ? [step("Vic connects", withVic(state, { at: "the object" }))] : []),
    ...removalSteps(config, has, state),
  ];
};

const removalSteps = (config: Config, has: Has, state: State): Steps => {
  const { vic, now, storage } = state;

  if (!config.has.removal || !now) {
    return [];
  }

  if (vic.removal === "none") {
    return [
      step(
        "the object stores the removal",
        withVic(withInstance(state, "the object", { removal: "stored here" }), {
          removal: "stored",
        }),
      ),
    ];
  }

  const steps: Array<Step<State>> = [];

  if (vic.at === "the object" && now.removal !== "unknown") {
    steps.push(step("the object closes Vic's connection", withVic(state, { at: "nowhere" })));
  }

  const waits = has(
    now.removal === "stored here"
      ? "a removal waits after a start"
      : "a removal that is asked again waits too",
  );

  if (vic.removal === "stored" && (storage.sinceStart === 0 || !waits)) {
    steps.push(
      step("the object says that the removal is done", withVic(state, { removal: "returned" })),
    );
  }

  return steps;
};

export const restoreSteps = (config: Config, state: State): Steps => {
  const { now, storage } = state;

  if (!config.has.restore || storage.history === 2) {
    return [];
  }

  const restored = withStorage(state, {
    history: 2,
    sinceRestore: config.check + config.margin,
  });

  return [
    ...(now ? [step("the operator takes the canvas back", restored)] : []),
    step("a backup comes back", end(restored, "the object")),
  ];
};
