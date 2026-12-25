import type { Step } from "../search.ts";
import { breaking } from "./change.ts";
import type { Has } from "./change.ts";
import { less, longAgo, nothing } from "./state.ts";
import type { Config, Instance, State, Timer } from "./state.ts";
import { isKeptAwakeByNothing } from "./steps.ts";

type Clock = "the object" | "the old instance" | "Ann";

/** Time goes on for everybody. A slow clock can miss the tick, but only so often. */
export const ticks = (config: Config, has: Has, state: State): ReadonlyArray<Step<State>> => {
  const { now, old, ann } = state;

  const canMiss = (timers: ReadonlyArray<Timer | null | undefined>): boolean => {
    const running = timers.filter((timer) => timer && timer.left > 0);

    return (
      running.length > 0 && running.every((timer) => (timer?.missed ?? 0) < config.missedTicks)
    );
  };

  const slow: ReadonlyArray<Clock> = [
    ...(canMiss([now?.check, now?.answer]) ? (["the object"] as const) : []),
    ...(canMiss([old?.check, old?.answer]) ? (["the old instance"] as const) : []),
    ...(canMiss([ann.belief, ann.grant]) ? (["Ann"] as const) : []),
  ];

  return subsetsOf(slow).map((missing) => ({
    name: missing.length === 0 ? "a tick" : `a tick that ${missing.join(" and ")} can not see`,
    next: tick(config, has, state, missing),
  }));
};

const subsetsOf = <T>([first, ...others]: ReadonlyArray<T>): ReadonlyArray<ReadonlyArray<T>> => {
  if (first === undefined) {
    return [[]];
  }

  const rest = subsetsOf(others);

  return [...rest, ...rest.map((subset) => [first, ...subset])];
};

const count = <T extends Timer>(timer: T, isMissing: boolean): T => {
  if (timer.left === 0) {
    return timer;
  }

  const next = isMissing
    ? { ...timer, missed: timer.missed + 1 }
    : { ...timer, left: timer.left - 1 };

  return next.left === 0 ? { ...next, ...nothing } : next;
};

const tick = (config: Config, has: Has, state: State, missing: ReadonlyArray<Clock>): State => {
  const { now, old, ann, vic, storage } = state;

  const later = (moment: number): number => Math.max(longAgo(config), moment - 1);

  const onInstance = (instance: Instance | null, isMissing: boolean): Instance | null =>
    instance && {
      ...instance,
      check: count(instance.check, isMissing),
      answer: instance.answer && count(instance.answer, isMissing),
      hold: less(instance.hold),
      moment: later(instance.moment),
      write: instance.write && { ...instance.write, moment: later(instance.write.moment) },
    };

  const isAnnMissing = missing.includes("Ann");

  const next: State = {
    ...state,
    now: onInstance(now, missing.includes("the object")),
    old: onInstance(old, missing.includes("the old instance")),
    ann: {
      ...ann,
      belief: count(ann.belief, isAnnMissing),
      grant: ann.grant && count(ann.grant, isAnnMissing),
      question:
        ann.question && ann.question.age < config.hold
          ? { ...ann.question, age: ann.question.age + 1 }
          : null,
    },
    vic: { ...vic, pass: less(vic.pass) },
    storage: {
      history: storage.history,
      sinceStart: less(storage.sinceStart),
      wait: less(storage.wait),
      sinceRestore: less(storage.sinceRestore),
      moment: later(storage.moment),
    },
  };

  return isKeptAwakeByNothing(has, state) ? breaking(next, "a quiet canvas can not sleep") : next;
};
