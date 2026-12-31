import {
  array,
  check,
  integer,
  maxLength,
  maxValue,
  minLength,
  minValue,
  number,
  optional,
  parse,
  picklist,
  pipe,
  record,
  string,
  strictObject,
  union,
  type InferOutput,
} from "valibot";

import { coordinateSchema, noteLength, strokeNumbers } from "./limits.ts";

export const ToolInput = record(string(), union([string(), number(), array(number())]));

export type ToolInput = InferOutput<typeof ToolInput>;

export const coordinate = pipe(
  number(),
  integer(),
  minValue(coordinateSchema.minimum),
  maxValue(coordinateSchema.maximum),
);

const moves = (points: Array<number>) =>
  points.every(
    (_, i) => i < 2 || i % 2 || points.slice(i, i + 2).join() !== points.slice(i - 2, i).join(),
  );

const clamp = (n: number) =>
  Math.round(Math.min(coordinateSchema.maximum, Math.max(coordinateSchema.minimum, n)) * 10) / 10;

const sharpTurn = (100 * Math.PI) / 180;

function curve(points: Array<number>, closed: boolean) {
  const count = points.length / 2;

  const at = (i: number) => {
    const k = closed ? (i + count) % count : i;

    return { x: points[2 * k] ?? 0, y: points[2 * k + 1] ?? 0 };
  };

  const heading = (i: number) => {
    if (!closed && (i === 0 || i === count - 1)) {
      return { x: 0, y: 0 };
    }

    const [before, here, after] = [at(i - 1), at(i), at(i + 1)];
    const into = Math.atan2(here.y - before.y, here.x - before.x);
    const out = Math.atan2(after.y - here.y, after.x - here.x);
    const turn = Math.abs(Math.atan2(Math.sin(out - into), Math.cos(out - into)));
    const angle = Math.atan2(Math.sin(into) + Math.sin(out), Math.cos(into) + Math.cos(out));

    return turn > sharpTurn ? { x: 0, y: 0 } : { x: Math.cos(angle), y: Math.sin(angle) };
  };

  let d = `M${at(0).x} ${at(0).y}`;

  if (count === 2) {
    return `${d}L${at(1).x} ${at(1).y}`;
  }

  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const [from, to] = [at(i), at(i + 1)];
    const [leave, arrive] = [heading(i), heading(i + 1)];
    const reach = Math.hypot(to.x - from.x, to.y - from.y) / 3;
    d +=
      `C${clamp(from.x + reach * leave.x)} ${clamp(from.y + reach * leave.y)}` +
      ` ${clamp(to.x - reach * arrive.x)} ${clamp(to.y - reach * arrive.y)} ${to.x} ${to.y}`;
  }

  return d;
}

const line = strictObject({
  points: pipe(
    array(coordinate),
    minLength(strokeNumbers.min),
    maxLength(strokeNumbers.max),
    check((points) => points.length % 2 === 0 && moves(points)),
  ),
  color: picklist(["white", "red"]),
  part: optional(pipe(string(), maxLength(noteLength.part))),
  ends: optional(picklist(["open", "closed"]), "open"),
});

export function inkOf(input: ToolInput) {
  const { points, color, ends } = parse(line, input);
  const back = points.length > 4 && points.slice(0, 2).join() === points.slice(-2).join();
  const closed = back || (ends === "closed" && points.length > 4);

  return { d: curve(back ? points.slice(0, -2) : points, closed), x: 0, y: 0, width: 2, color };
}
