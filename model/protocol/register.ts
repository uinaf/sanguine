/** Gives each different value a number. A state is then a few numbers, and equal states are equal text. */
export class Register<T> {
  readonly #values: Array<T> = [];
  readonly #byValue = new Map<T, number>();
  readonly #byText = new Map<string, number>();

  numberOf(value: T): number {
    const known = this.#byValue.get(value);

    if (known !== undefined) {
      return known;
    }

    const text = JSON.stringify(value);
    const same = this.#byText.get(text);

    if (same !== undefined) {
      return same;
    }

    const number = this.#values.push(value) - 1;
    this.#byValue.set(value, number);
    this.#byText.set(text, number);

    return number;
  }

  valueOf(number: number): T {
    const value = this.#values[number];

    if (value === undefined) {
      throw new Error(`nothing has the number ${number}`);
    }

    return value;
  }
}

/** Writes each number as two characters, so there is room for four billion values of each part. */
export const pack = (...numbers: ReadonlyArray<number>): string => {
  const codes: Array<number> = [];

  for (const number of numbers) {
    codes.push(number >>> 16, number & 0xff_ff);
  }

  return String.fromCharCode(...codes);
};

export const unpack = (key: string, at: number): number =>
  key.charCodeAt(2 * at) * 0x1_00_00 + key.charCodeAt(2 * at + 1);
