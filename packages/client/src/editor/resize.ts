import { stroke, type Point } from "./ink.ts";

/** Which corner moves, as the person sees it. The opposite one stays. */
export type Corner = { x: "left" | "right"; y: "top" | "bottom" };

type Drawn = { tool: "box" | "ellipse"; from: Point; to: Point };

const n = String.raw`(-?\d+(?:\.\d+)?)`;
const box = new RegExp(`^M${n} ${n}H${n}V${n}H${n}Z$`, "u");
const ellipse = new RegExp(`^M${n} ${n}a${n} ${n} 0 0 0 ${n} 0a${n} ${n} 0 0 0 ${n} 0Z$`, "u");

const draw = ({ tool, from, to }: Drawn) => stroke(tool, from)(to);

function numbers(pattern: RegExp, d: string) {
  return pattern.exec(d)?.slice(1).map(Number);
}

function read(d: string): Drawn | undefined {
  const [left = 0, top = 0, right = 0, bottom = 0] = numbers(box, d) ?? [];
  const [x = 0, middle = 0, , half = 0, span = 0] = numbers(ellipse, d) ?? [];

  const candidates: ReadonlyArray<Drawn> = [
    { tool: "box", from: { x: left, y: top }, to: { x: right, y: bottom } },
    { tool: "ellipse", from: { x, y: middle - half }, to: { x: x + span, y: middle + half } },
  ];

  return candidates.find((drawn) => draw(drawn) === d);
}

export const canResize = (d: string) => read(d) !== undefined;

function drag(fixed: number, moving: number, by: number, side: 1 | -1) {
  const length = moving + by - fixed;

  return fixed + (Math.sign(length) || side) * Math.max(1, Math.abs(length));
}

/** The path with one corner moved. Any other path comes back as it is. */
export function resize(d: string, corner: Corner, by: Point): string {
  const drawn = read(d);

  if (!drawn) {
    return d;
  }

  const { tool } = drawn;
  const from = { ...drawn.from };
  const to = { ...drawn.to };

  if (by.x) {
    const isRight = corner.x === "right";
    const [moving, fixed] = to.x >= from.x === isRight ? [to, from] : [from, to];
    moving.x = drag(fixed.x, moving.x, by.x, isRight ? 1 : -1);

    if (tool === "ellipse") {
      moving.x = Math.round(moving.x * 10) / 10;
    }
  }

  if (by.y) {
    const isBottom = corner.y === "bottom";
    const [moving, fixed] = to.y >= from.y === isBottom ? [to, from] : [from, to];
    moving.y = drag(fixed.y, moving.y, by.y, isBottom ? 1 : -1);

    if (tool === "ellipse") {
      const middle = Math.round((fixed.y + moving.y) * 5) / 10;
      moving.y = 2 * middle - fixed.y;
    }
  }

  return draw({ tool, from, to });
}
