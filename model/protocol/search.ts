export interface Step<S> {
  readonly name: string;
  readonly next: S;
}

/** Turns a state into a short text and back. Two states are the same when their texts are. */
export interface Book<S> {
  readonly write: (state: S) => string;
  readonly read: (key: string) => S;
}

export interface Model<S> {
  readonly start: S;
  readonly steps: (state: S) => ReadonlyArray<Step<S>>;
  /** The promises that this state breaks. */
  readonly broken: (state: S) => ReadonlyArray<string>;
  /** Everything that somebody waits for has come. Only then may a story end. */
  readonly isDone: (state: S) => boolean;
  /** A story may go round for ever when it comes to a state again and again where nobody waits. */
  readonly isWaiting?: (state: S) => boolean;
  readonly openBook: () => Book<S>;
}

export type Outcome =
  | {
      readonly tag: "holds";
      readonly states: number;
      /** A story that is done rests, and this rest counts as a step. */
      readonly steps: number;
      /** The number of steps to the state that is farthest from the start. */
      readonly depth: number;
    }
  | {
      readonly tag: "breaks";
      readonly promises: ReadonlyArray<string>;
      readonly story: ReadonlyArray<string>;
    }
  | { readonly tag: "unfinished"; readonly states: number };

export const stuck = "somebody waits for ever";
export const endless = "a story goes round in a circle";

class Places {
  readonly #maps = Array.from({ length: 16 }, () => new Map<string, number>());

  #mapOf(key: string): Map<string, number> {
    let sum = 0;

    for (let at = 1; at < key.length; at += 2) {
      sum += key.charCodeAt(at);
    }

    const map = this.#maps[sum % this.#maps.length];

    if (!map) {
      throw new Error("a key has no map");
    }

    return map;
  }

  get(key: string): number | undefined {
    return this.#mapOf(key).get(key);
  }

  set(key: string, place: number): void {
    this.#mapOf(key).set(key, place);
  }
}

const at = <T>(list: ReadonlyArray<T>, place: number): T => {
  const value = list[place];

  if (value === undefined) {
    throw new Error(`nothing at place ${place}`);
  }

  return value;
};

const breaks = (promises: ReadonlyArray<string>, story: ReadonlyArray<string>): Outcome => ({
  tag: "breaks",
  promises,
  story,
});

/** Visits every state, the nearest first, so the first broken promise comes with a shortest story. */
export const search = <S>(
  { start, steps, broken, isDone, isWaiting = () => true, openBook }: Model<S>,
  { maxStates = 60_000_000, mustEnd = false }: { maxStates?: number; mustEnd?: boolean } = {},
): Outcome => {
  const book = openBook();
  const places = new Places();
  const keys: Array<string> = [];
  const parents: Array<number> = [];

  const add = (key: string, parent: number): number => {
    const place = keys.push(key) - 1;
    parents.push(parent);
    places.set(key, place);

    return place;
  };

  const storyTo = (place: number): ReadonlyArray<string> => {
    const story: Array<string> = [];

    for (let child = place; child > 0; child = at(parents, child)) {
      const key = at(keys, child);
      const before = steps(book.read(at(keys, at(parents, child))));
      story.push(before.find(({ next }) => book.write(next) === key)?.name ?? "?");
    }

    return story.toReversed();
  };

  const findCircle = (): ReadonlyArray<string> | null => {
    const isOnPath = new Uint8Array(keys.length);
    const isLeft = new Uint8Array(keys.length);

    const open = (place: number, name: string) => {
      const state = book.read(at(keys, place));
      isOnPath[place] = 1;

      const ahead = isWaiting(state)
        ? steps(state).map((step) => ({
            name: step.name,
            place: places.get(book.write(step.next)) ?? 0,
          }))
        : [];

      return { place, name, ahead };
    };

    for (const root of keys.keys()) {
      const path = isLeft[root] ? [] : [open(root, "")];

      for (let last = path.at(-1); last; last = path.at(-1)) {
        const step = last.ahead.pop();

        if (!step) {
          isOnPath[last.place] = 0;
          isLeft[last.place] = 1;
          path.pop();
        } else if (isOnPath[step.place]) {
          const circle = path.slice(path.findIndex(({ place }) => place === step.place) + 1);

          return [...storyTo(step.place), ...circle.map(({ name }) => name), step.name];
        } else if (!isLeft[step.place]) {
          path.push(open(step.place, step.name));
        }
      }
    }

    return null;
  };

  const atOnce = broken(start);

  if (atOnce.length > 0) {
    return breaks(atOnce, []);
  }

  add(book.write(start), 0);

  let count = 0;
  let depth = 0;
  let levelEnd = 1;

  for (let place = 0; place < keys.length; place += 1) {
    if (place === levelEnd) {
      depth += 1;
      levelEnd = keys.length;
    }

    const state = book.read(at(keys, place));
    const ahead = steps(state);
    count += Math.max(1, ahead.length);

    if (ahead.length === 0 && !isDone(state)) {
      return breaks([stuck], storyTo(place));
    }

    for (const { next } of ahead) {
      const key = book.write(next);

      if (places.get(key) === undefined) {
        const child = add(key, place);
        const promises = broken(next);

        if (promises.length > 0) {
          return breaks(promises, storyTo(child));
        }
      }
    }

    if (keys.length > maxStates) {
      return { tag: "unfinished", states: keys.length };
    }
  }

  const circle = mustEnd ? findCircle() : null;

  return circle
    ? breaks([endless], circle)
    : { tag: "holds", states: keys.length, steps: count, depth };
};

export type Replay =
  | { readonly tag: "kept" }
  | { readonly tag: "impossible"; readonly step: string }
  | { readonly tag: "breaks"; readonly promises: ReadonlyArray<string>; readonly after: number };

/** Plays one story step by step, and says where it breaks a promise or can not go on. */
export const replay = <S>(
  { start, steps, broken, isDone, isWaiting = () => true, openBook }: Model<S>,
  story: ReadonlyArray<string>,
  { mustEnd = false }: { mustEnd?: boolean } = {},
): Replay => {
  const book = openBook();
  const before: Array<{ readonly key: string; readonly isWaiting: boolean }> = [];
  let state = start;

  for (const [done, name] of story.entries()) {
    const [step, other] = steps(state).filter((each) => each.name === name);

    if (other) {
      throw new Error(`two steps have the name "${name}"`);
    }

    if (!step) {
      return { tag: "impossible", step: name };
    }

    before.push({ key: book.write(state), isWaiting: isWaiting(state) });
    state = step.next;
    const promises = broken(state);

    if (promises.length > 0) {
      return { tag: "breaks", promises, after: done + 1 };
    }
  }

  const last = book.write(state);
  const again = before.findIndex(({ key }) => key === last);

  if (mustEnd && again !== -1 && before.slice(again).every((one) => one.isWaiting)) {
    return { tag: "breaks", promises: [endless], after: story.length };
  }

  return steps(state).length === 0 && !isDone(state)
    ? { tag: "breaks", promises: [stuck], after: story.length }
    : { tag: "kept" };
};
