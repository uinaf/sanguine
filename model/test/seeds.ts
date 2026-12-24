/** The wide run is a task of this folder. CI runs it once a day, not in every `verify`. */
export const isWide = process.env["MODEL_WIDE"] === "1";

export const range = (first: number, last: number): ReadonlyArray<number> =>
  Array.from({ length: last - first + 1 }, (_, at) => first + at);

/** Each planted break fails in one of them. In 93, a resend stands beside the edit that is stored. */
export const plantedSeeds = isWide ? range(1, 100) : [93, 31, 37, 190, 58, 69, 39, 3151, 59];

/** Each lossy core fails in one of them, or in the fixed case with large heads. */
export const lossSeeds = [
  51, 171, 143, 50, 128, 94, 57, 20, 145, 42, 111, 161, 92, 17, 148, 81, 91, 199, 131, 155, 102, 85,
  28, 173, 98, 70, 3157, 87, 53, 88, 192, 46, 154,
];

/** Each field of an output occurs in one of them. */
export const mistakeSeeds = [112, 184, 143, 144, 94, 103];
