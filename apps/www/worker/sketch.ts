import type { Ink } from "@sanguine.build/client/editor";

export type Point = readonly [x: number, y: number];

export type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** One movement of the pen, in the square that the model draws in. */
export type PenStroke = {
  readonly color: Ink["color"];
  readonly points: ReadonlyArray<Point>;
  readonly isClosed: boolean;
};

/** The side of the square that the model draws in. */
export const paperSize = 400;

const most = { points: 60, outside: paperSize / 4 };
const sharpTurn = (100 * Math.PI) / 180;
const roundCorners = 8;
const stepsInCurve = 10;

const isInside = ([x, y]: Point): boolean =>
  [x, y].every((each) => each >= -most.outside && each <= paperSize + most.outside);

function around([x, y, across = 0, down = across]: ReadonlyArray<number>): ReadonlyArray<Point> {
  return Array.from({ length: roundCorners }, (_, at): Point => {
    const angle = (at / roundCorners - 1 / 4) * 2 * Math.PI;

    return [(x ?? 0) + across * Math.cos(angle), (y ?? 0) + down * Math.sin(angle)];
  });
}

/**
 * Reads one line of the model, such as `white open 10,20 30,40` or `red circle 200,200 50`. Models add
 * or forget words, so only the color and the numbers have to be there. Nothing when it is no stroke.
 */
export function readStroke(line: string): PenStroke | undefined {
  const color = /\b(?:white|red)\b/iu.exec(line)?.[0].toLowerCase() === "red" ? "red" : "white";

  if (!/^\W*(?:\w+ )?(?:white|red)\b/iu.test(line)) {
    return undefined;
  }

  const numbers = (line.match(/-?\d+(?:\.\d+)?/gu) ?? []).map(Number);
  const isRound = /\b(?:circle|ellipse)\b/iu.test(line);

  const points = isRound
    ? around(numbers)
    : numbers.flatMap((x, at): ReadonlyArray<Point> =>
        at % 2 === 0 && numbers[at + 1] !== undefined ? [[x, numbers[at + 1] ?? 0]] : [],
      );

  const moving = points.filter(([x, y], at) => {
    const before = points[at - 1];

    return before === undefined || before[0] !== x || before[1] !== y;
  });

  const [first, last] = [moving[0], moving.at(-1)];

  const isBack =
    moving.length > 3 && first !== undefined && first[0] === last?.[0] && first[1] === last[1];

  const own = isBack ? moving.slice(0, -1) : moving;

  if (own.length < 2 || own.length > most.points || !own.every(isInside)) {
    return undefined;
  }

  return {
    ...{ color, points: own },
    isClosed: own.length > 2 && (isRound || isBack || /\bclosed\b/iu.test(line)),
  };
}

const tenth = (value: number): number => Math.round(value * 10) / 10;
const pair = ([x, y]: Point): string => `${tenth(x)} ${tenth(y)}`;

type Curve = readonly [from: Point, leave: Point, arrive: Point, to: Point];

function curvesOf({ points, isClosed }: PenStroke): ReadonlyArray<Curve> {
  const count = points.length;
  const at = (index: number): Point => points[(index + count) % count] ?? [0, 0];

  const heading = (index: number): Point => {
    if (!isClosed && (index === 0 || index === count - 1)) {
      return [0, 0];
    }

    const [before, here, after] = [at(index - 1), at(index), at(index + 1)];
    const into = Math.atan2(here[1] - before[1], here[0] - before[0]);
    const out = Math.atan2(after[1] - here[1], after[0] - here[0]);
    const turn = Math.abs(Math.atan2(Math.sin(out - into), Math.cos(out - into)));
    const along = Math.atan2(Math.sin(into) + Math.sin(out), Math.cos(into) + Math.cos(out));

    return turn > sharpTurn ? [0, 0] : [Math.cos(along), Math.sin(along)];
  };

  return Array.from({ length: isClosed ? count : count - 1 }, (_, index): Curve => {
    const [from, to] = [at(index), at(index + 1)];
    const [leave, arrive] = [heading(index), heading((index + 1) % count)];
    const reach = Math.hypot(to[0] - from[0], to[1] - from[1]) / 3;

    return [
      from,
      [from[0] + reach * leave[0], from[1] + reach * leave[1]],
      [to[0] - reach * arrive[0], to[1] - reach * arrive[1]],
      to,
    ];
  });
}

function onCurve([from, leave, arrive, to]: Curve, share: number): Point {
  const rest = 1 - share;

  const along = (axis: 0 | 1) =>
    rest ** 3 * from[axis] +
    3 * rest ** 2 * share * leave[axis] +
    3 * rest * share ** 2 * arrive[axis] +
    share ** 3 * to[axis];

  return [along(0), along(1)];
}

/** The stroke at its place on the canvas: the path to save, and the way that the pen goes. */
export function placeStroke(stroke: PenStroke, { x, y, width }: Box) {
  const scale = width / paperSize;
  const onPaper = (at: number) => Math.min(paperSize, Math.max(0, at)) * scale;

  const points = stroke.points.map(([across, down]): Point => [
    x + onPaper(across),
    y + onPaper(down),
  ]);

  const curves = curvesOf({ ...stroke, points });
  const start = points[0] ?? [x, y];

  const path = curves
    .map(([, leave, arrive, to]) => `C${pair(leave)} ${pair(arrive)} ${pair(to)}`)
    .join("");

  const way = [
    start,
    ...curves.flatMap((curve) =>
      Array.from({ length: stepsInCurve }, (_, step) => onCurve(curve, (step + 1) / stepsInCurve)),
    ),
  ];

  return { path: `M${pair(start)}${path}`, way };
}

const shared = (one: number, size: number, other: number, otherSize: number): number =>
  Math.max(0, Math.min(one + size, other + otherSize) - Math.max(one, other));

const overlap = (one: Box, other: Box): number =>
  shared(one.x, one.width, other.x, other.width) * shared(one.y, one.height, other.y, other.height);

const steps = Array.from({ length: 13 }, (_, step) => step / 12);
const size = { ofView: 0.216, least: 90, most: 600, smaller: [1, 0.75, 0.55], margin: 0.06 };
const rings = Array.from({ length: 42 }, (_, ring) => ring + 1);

function squares(view: Box, side: number, ring: number): ReadonlyArray<Box> {
  const gap = ring * side * 1.1;
  const [x, y] = [view.x - gap, view.y - gap];
  const [width, height] = [view.width + 2 * gap - side, view.height + 2 * gap - side];

  return steps.flatMap((across) =>
    steps
      .filter((down) => ring === 0 || [across, down].some((at) => at === 0 || at === 1))
      .map((down) => ({
        ...{ x: x + width * across, y: y + height * down },
        ...{ width: side, height: side },
      })),
  );
}

/**
 * Where an agent draws: a free square in what somebody sees, else a smaller one, else the nearest one
 * outside, as far as the edge of a crowded drawing. Only when all of that is full does it draw over
 * something. `random` decides between equal ones.
 */
export function findSpace(view: Box, taken: ReadonlyArray<Box>, random: () => number): Box {
  const side = Math.min(
    size.most,
    Math.max(size.least, Math.max(view.width, view.height) * size.ofView),
    Math.min(view.width, view.height),
  );

  const around = ({ x, y, width, height }: Box): Box => {
    const margin = width * size.margin;

    return {
      ...{ x: x - margin, y: y - margin },
      ...{ width: width + 2 * margin, height: height + 2 * margin },
    };
  };

  const isFree = (box: Box): boolean => {
    const own = around(box);

    return taken.every((other) => overlap(own, other) === 0);
  };

  const covered = (box: Box): number => {
    const own = around(box);

    return taken.reduce((sum, other) => sum + overlap(own, other), 0);
  };

  const inView = size.smaller.map((part) => squares(view, side * part, 0));

  function* nearestFirst() {
    yield* inView;

    for (const ring of rings) {
      yield squares(view, side, ring);
    }
  }

  for (const some of nearestFirst()) {
    const free = some.filter(isFree);
    const one = free[Math.floor(random() * free.length)];

    if (one !== undefined) {
      return one;
    }
  }

  const [best] = (inView[0] ?? [])
    .map((box) => ({ box, cost: covered(box) }))
    .toSorted((one, other) => one.cost - other.cost);

  return best?.box ?? { ...view, width: side, height: side };
}
