export type Random = {
  below: (limit: number) => number;
  chance: (share: number) => boolean;
  pick: <Item>(items: ReadonlyArray<Item>) => Item;
};

export function randomFrom(seed: number): Random {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d_2b_79_f5) >>> 0;

    let mixed = Math.imul(state ^ (state >>> 15), state | 1);

    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };

  const below = (limit: number): number => Math.floor(next() * limit);

  return {
    below,
    chance: (share) => next() < share,
    pick: (items) => {
      const [item] = items.slice(below(items.length));

      if (item === undefined) {
        throw new Error("there is nothing to pick from");
      }

      return item;
    },
  };
}
