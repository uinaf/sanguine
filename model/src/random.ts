/** Seeds have 32 bits. */
export const lastSeed = 2 ** 32 - 1;

export class Random {
  #state: number;

  constructor(seed: number) {
    this.#state = seed >>> 0;
  }

  #next(): number {
    this.#state = (this.#state + 0x9e_37_79_b9) >>> 0;
    let mixed = this.#state;
    mixed = Math.imul(mixed ^ (mixed >>> 16), 0x21_f0_aa_ad);
    mixed = Math.imul(mixed ^ (mixed >>> 15), 0x73_5a_2d_97);

    return (mixed ^ (mixed >>> 15)) >>> 0;
  }

  between(low: number, high: number): number {
    return low + Math.floor((this.#next() / 2 ** 32) * (high - low + 1));
  }

  chance(percent: number): boolean {
    return this.between(1, 100) <= percent;
  }

  pick<T>(list: readonly [T, ...Array<T>]): T {
    return list[this.between(0, list.length - 1)] ?? list[0];
  }

  pickFrom<T>(list: ReadonlyArray<T>): T | undefined {
    return list[this.between(0, list.length - 1)];
  }

  weighted<K extends string>(weights: Readonly<Record<K, number>>): K {
    const total = Object.values<number>(weights).reduce((sum, weight) => sum + weight, 0);
    let left = this.between(1, total);

    for (const key in weights) {
      left -= weights[key];

      if (left <= 0) {
        return key;
      }
    }

    throw new Error("weights must add up to more than 0");
  }
}
