import {
  check,
  finite,
  number,
  object,
  parse,
  picklist,
  pipe,
  string,
  type InferOutput,
} from "valibot";

export type DrawingTool = "pen" | "arrow" | "box" | "ellipse";

export type Point = { x: number; y: number };

const coordinate = pipe(number(), finite());

const Ink = object({
  d: pipe(
    string(),
    check(
      (d) =>
        /^\s*[Mm][\s0-9.,+eEaAcChHlLmMqQsStTvVzZ-]+$/u.test(d) &&
        CSS.supports("offset-path", `path("${d.replaceAll(/\s/gu, " ")}")`),
    ),
  ),
  x: coordinate,
  y: coordinate,
  width: pipe(
    coordinate,
    check((width) => width > 0),
  ),
  color: picklist(["white", "red"]),
});

export type Ink = InferOutput<typeof Ink>;

export type Color = Ink["color"];

/** Only for pages. It throws where there is no `CSS`, as in Node and in a worker. */
export function decode(value: string): Ink | undefined {
  if (typeof CSS === "undefined") {
    throw new Error("decode works only in a browser page, because CSS.supports checks the path");
  }

  if (!value) {
    return;
  }

  try {
    return parse(Ink, JSON.parse(value));
  } catch {
    return;
  }
}

const round = (n: number) => Math.round(n * 10) / 10;
const pair = (x: number, y: number) => `${round(x)} ${round(y)}`;

export function stroke(tool: DrawingTool, start: Point) {
  const { x, y } = start;
  const origin = `M${pair(x, y)}`;
  let curve = origin;
  let last = start;

  return (end: Point) => {
    const dx = end.x - x;
    const dy = end.y - y;
    const tip = pair(end.x, end.y);

    if (tool === "pen") {
      if (Math.hypot(end.x - last.x, end.y - last.y) >= 0.5) {
        curve += `Q${pair(last.x, last.y)} ${pair((last.x + end.x) / 2, (last.y + end.y) / 2)}`;
        last = end;
      }

      return `${curve}L${tip}`;
    }

    if (!dx && !dy) {
      return `${origin}l0 0`;
    }

    if (tool === "box") {
      return `${origin}H${round(end.x)}V${round(end.y)}H${round(x)}Z`;
    }

    if (tool === "ellipse") {
      const span = round(dx);
      const arc = `a${Math.abs(span) / 2} ${Math.abs(round(dy)) / 2} 0 0 0 `;

      return `M${pair(x, y + dy / 2)}${arc}${span} 0${arc}${-span} 0Z`;
    }

    const angle = Math.atan2(dy, dx);
    const size = Math.min(18, Math.hypot(dx, dy) * 0.4);
    const wing = (a: number) => pair(end.x - size * Math.cos(a), end.y - size * Math.sin(a));

    return `${origin}L${tip}M${wing(angle - 0.5)}L${tip}L${wing(angle + 0.5)}`;
  };
}
