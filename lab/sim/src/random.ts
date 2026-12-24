function mix(state: number): number {
  let mixed = Math.imul(state ^ (state >>> 16), 0x21_f0_aa_ad);

  mixed = Math.imul(mixed ^ (mixed >>> 15), 0x73_5a_2d_97);

  return (mixed ^ (mixed >>> 15)) >>> 0;
}

/** From 0 up to 1. The same seed and name always give the same number. */
export function luckOf(seed: number, name: string): number {
  let state = mix((seed + 0x9e_37_79_b9) >>> 0);

  for (let index = 0; index < name.length; index += 1) {
    state = mix((state + name.charCodeAt(index) + 0x9e_37_79_b9) >>> 0);
  }

  return state / 2 ** 32;
}

export type Random = {
  readonly between: (low: number, high: number) => number;
  readonly chance: (percent: number) => boolean;
  readonly pick: <T>(first: T, ...others: ReadonlyArray<T>) => T;
};

export function newRandom(seed: number): Random {
  let turn = 0;

  const between = (low: number, high: number): number =>
    low + Math.floor(luckOf(seed, String((turn += 1))) * (high - low + 1));

  return {
    between,
    chance: (percent) => between(1, 100) <= percent,
    pick: (first, ...others) => others[between(0, others.length) - 1] ?? first,
  };
}
