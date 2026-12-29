import {
  check,
  integer,
  maxValue,
  minValue,
  number,
  parse,
  picklist,
  pipe,
  strictObject,
  strictTuple,
} from "valibot";

import type { Ink } from "../../www/src/drawing/ink.ts";

export const slots = 40;
const coordinate = pipe(number(), integer(), minValue(-64), maxValue(64));
const line = strictObject({
  points: pipe(
    strictTuple([coordinate, coordinate, coordinate, coordinate]),
    check(([x, y, u, v]) => x !== u || y !== v),
  ),
  color: picklist(["white", "red"]),
});

// Construct the path from validated endpoints. The artist cannot supply SVG or a translation.
export function inkOf(input: unknown): Ink {
  const {
    points: [x, y, u, v],
    color,
  } = parse(line, input);

  return { d: `M${x} ${y}L${u} ${v}`, x: 0, y: 0, width: 2, color };
}
