import { pack, Register, unpack } from "../register.ts";
import type { Book, Model } from "../search.ts";
import { forget } from "./change.ts";
import { startOf } from "./state.ts";
import type { Ann, Config, Guard, Instance, SleepPromise, State, Storage, Vic } from "./state.ts";
import { annSteps, instanceSteps, lifeSteps, restoreSteps, vicSteps } from "./steps.ts";
import { ticks } from "./time.ts";

/** One object that sleeps and wakes, an instance of it that still runs, and a clock. */
export const sleepModel = (
  config: Config,
  watched: ReadonlyArray<SleepPromise> | null = null,
): Model<State> => {
  const has = (guard: Guard) => !config.without.has(guard);

  return {
    start: startOf(config),
    steps: (state) =>
      [
        ...ticks(config, has, state),
        ...lifeSteps(config, has, state),
        ...instanceSteps(config, has, state),
        ...annSteps(config, state),
        ...vicSteps(config, has, state),
        ...restoreSteps(config, state),
      ].map(({ name, next }) => ({ name, next: forget(has, next) })),
    broken: ({ broken }) =>
      broken !== null && (watched === null || watched.includes(broken)) ? [broken] : [],
    isDone: () => true,
    openBook,
  };
};

const openBook = (): Book<State> => {
  const instances = new Register<Instance | null>();
  const anns = new Register<Ann>();
  const vics = new Register<Vic>();
  const others = new Register<{ storage: Storage; broken: SleepPromise | null }>();

  return {
    write: ({ now, old, ann, vic, storage, broken }) =>
      pack(
        instances.numberOf(now),
        instances.numberOf(old),
        anns.numberOf(ann),
        vics.numberOf(vic),
        others.numberOf({ storage, broken }),
      ),
    read: (key) => ({
      now: instances.valueOf(unpack(key, 0)),
      old: instances.valueOf(unpack(key, 1)),
      ann: anns.valueOf(unpack(key, 2)),
      vic: vics.valueOf(unpack(key, 3)),
      ...others.valueOf(unpack(key, 4)),
    }),
  };
};
