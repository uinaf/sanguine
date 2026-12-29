import {
  array,
  check,
  integer,
  maxValue,
  minValue,
  number,
  parse,
  picklist,
  pipe,
  record,
  string,
  strictObject,
  strictTuple,
  union,
  type InferOutput,
} from "valibot";

import type { Ink } from "../../www/src/drawing/ink.ts";

export const slots = 40;
export const ToolInput = record(string(), union([string(), number(), array(number())]));

export type ToolInput = InferOutput<typeof ToolInput>;

const coordinate = pipe(number(), integer(), minValue(-64), maxValue(64));

const line = strictObject({
  points: pipe(
    strictTuple([coordinate, coordinate, coordinate, coordinate]),
    check(([x, y, u, v]) => x !== u || y !== v),
  ),
  color: picklist(["white", "red"]),
});

export function inkOf(input: ToolInput): Ink {
  const {
    points: [x, y, u, v],
    color,
  } = parse(line, input);

  return { d: `M${x} ${y}L${u} ${v}`, x: 0, y: 0, width: 2, color };
}
