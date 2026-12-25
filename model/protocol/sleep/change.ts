import { nothing, timerOf } from "./state.ts";
import type {
  Ann,
  Config,
  Guard,
  Instance,
  InstanceName,
  State,
  Storage,
  SleepPromise,
  Vic,
} from "./state.ts";

export type Has = (guard: Guard) => boolean;

export const withInstance = (
  state: State,
  name: InstanceName,
  change: Partial<Instance>,
): State => {
  const instance = name === "the object" ? state.now : state.old;

  return instance ? setInstance(state, name, { ...instance, ...change }) : state;
};

const setInstance = (state: State, name: InstanceName, instance: Instance | null): State =>
  name === "the object" ? { ...state, now: instance } : { ...state, old: instance };

export const withAnn = (state: State, change: Partial<Ann>): State => ({
  ...state,
  ann: { ...state.ann, ...change },
});

export const withVic = (state: State, change: Partial<Vic>): State => ({
  ...state,
  vic: { ...state.vic, ...change },
});

export const withStorage = (state: State, change: Partial<Storage>): State => ({
  ...state,
  storage: { ...state.storage, ...change },
});

export const breaking = (state: State, broken: SleepPromise): State => ({ ...state, broken });

/** The instance is gone, and so are its connections. */
export const end = (state: State, name: InstanceName): State => {
  const { ann, vic } = state;

  return {
    ...setInstance(state, name, null),
    ann: {
      ...ann,
      at: ann.at === name ? "nowhere" : ann.at,
      question: ann.question?.to === name ? null : ann.question,
    },
    vic: { ...vic, at: vic.at === name ? "nowhere" : vic.at },
  };
};

const nameOfOld = (name: InstanceName): InstanceName =>
  name === "the object" ? "the old instance" : name;

/** Its connections stay with the instance that was the object until now. */
export const becomeOld = (state: State): State => {
  const { ann, vic, now } = state;

  return {
    ...state,
    now: null,
    old: now,
    ann: {
      ...ann,
      at: ann.at === "nowhere" ? ann.at : nameOfOld(ann.at),
      question: ann.question && { ...ann.question, to: nameOfOld(ann.question.to) },
    },
    vic: { ...vic, at: vic.at === "nowhere" ? vic.at : nameOfOld(vic.at) },
  };
};

const waitOf = (config: Config, has: Has, { ann, vic, storage }: State): number => {
  if (config.has.storedEnd) {
    return storage.end;
  }

  const isOpen = ann.at === "the object" || vic.at === "the object";

  const waits = has(
    isOpen
      ? "agents wait after a wake with open sockets"
      : "agents wait after a start without sockets",
  );

  if (!waits) {
    return 0;
  }

  return storage.wait > 0 && !has("a wait begins again at each start") ? storage.wait : config.wait;
};

/** A new instance begins with a write, so it is current, and then it reads. */
export const start = (config: Config, has: Has, state: State): State => {
  const { vic, storage } = state;
  const isRemoved = vic.removal !== "none" && has("a start asks the log who was removed");
  const isOther = vic.history !== storage.history;

  const isClosed =
    vic.at === "the object" && isOther && has("a start compares the history of each socket");

  return withStorage(
    {
      ...state,
      now: {
        check: timerOf(config.check),
        answer: null,
        hold: 0,
        edit: "none",
        removal: isRemoved ? "read in the log" : "unknown",
        history: storage.history,
        end: timerOf(storage.end),
      },
      vic: { ...vic, at: isClosed ? "nowhere" : vic.at },
    },
    { sinceStart: config.check + config.margin, wait: waitOf(config, has, state) },
  );
};

/** Drops what can not matter any more, so that equal states become one. */
export const forget = (has: Has, state: State): State => {
  const { now, old, storage } = state;
  const isWaitKept = now !== null || !has("a wait begins again at each start");

  return {
    ...state,
    storage: {
      ...storage,
      sinceStart: old ? storage.sinceStart : 0,
      wait: isWaitKept ? storage.wait : 0,
    },
    ann: {
      ...state.ann,
      belief: state.ann.belief.left > 0 ? state.ann.belief : nothing,
      grant: (state.ann.grant?.left ?? 0) > 0 ? state.ann.grant : null,
    },
  };
};
