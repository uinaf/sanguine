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

const waitOf = (config: Config, has: Has, { storage }: State, behind: number): number => {
  if (config.wait !== null) {
    return config.wait;
  }

  return has("agents wait after a start until the stored moment")
    ? Math.max(0, storage.moment + behind + config.margin)
    : 0;
};

/** A new instance begins with a write, so it is current, and then it reads. */
export const start = (config: Config, has: Has, state: State, behind: number): State => {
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
        later: 0,
        removal: isRemoved ? "read in the log" : "unknown",
        history: storage.history,
        behind,
        moment: storage.moment,
        write: null,
      },
      vic: { ...vic, at: isClosed ? "nowhere" : vic.at },
    },
    { sinceStart: config.check + config.margin, wait: waitOf(config, has, state, behind) },
  );
};

/** Drops what can not matter any more, so that equal states become one. */
export const forget = (state: State): State => {
  const { now, old, storage } = state;
  const isWaiting = now?.edit === "waits" && storage.wait > 0;

  return {
    ...state,
    now: now && !isWaiting ? { ...now, later: 0 } : now,
    storage: {
      ...storage,
      sinceStart: old ? storage.sinceStart : 0,
      wait: now ? storage.wait : 0,
    },
    ann: {
      ...state.ann,
      belief: state.ann.belief.left > 0 ? state.ann.belief : nothing,
      grant: (state.ann.grant?.left ?? 0) > 0 ? state.ann.grant : null,
    },
  };
};
