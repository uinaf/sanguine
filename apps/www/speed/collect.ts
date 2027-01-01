import type { Point, Row, SpeedState } from "./shared.ts";
import { strokeCount } from "./shared.ts";

const cell = (value: number) => value.toFixed(2).padStart(10);

function summarize(values: ReadonlyArray<number>, higherIsBetter = false) {
  const sorted = [...values].sort((a, b) => a - b);

  const at = (q: number) => {
    const where = (sorted.length - 1) * q;
    const low = Math.floor(where);
    const high = Math.ceil(where);
    const a = sorted[low] ?? 0;
    const b = sorted[high] ?? a;

    return a + (b - a) * (where - low);
  };

  return {
    median: at(0.5),
    p95: at(0.95),
    worst: higherIsBetter ? (sorted[0] ?? 0) : (sorted.at(-1) ?? 0),
  };
}

function project(point: Point, start: Point, end: Point) {
  const vx = end.x - start.x;
  const vy = end.y - start.y;
  const length = Math.hypot(vx, vy);

  if (length === 0) {
    return { along: 0, off: Number.POSITIVE_INFINITY };
  }

  const px = point.x - start.x;
  const py = point.y - start.y;

  return {
    along: (px * vx + py * vy) / (length * length),
    off: Math.abs(px * vy - py * vx) / length,
  };
}

export function collect(
  first: SpeedState,
  second: SpeedState,
  tab: string,
  ids: ReadonlyArray<string>,
): Array<Row> {
  const ownDom: Array<number> = [];
  const ownFrame: Array<number> = [];
  const peerAtMove: Array<number> = [];
  const lineShown: Array<number> = [];
  const strokeSaved: Array<number> = [];
  const frameRates: Array<number> = [];
  const longestGaps: Array<number> = [];

  if (
    first.downs.length !== strokeCount ||
    first.ups.length !== strokeCount ||
    ids.length !== strokeCount
  ) {
    throw new Error(
      `Expected ${strokeCount} strokes, saw ${first.downs.length} downs and ${first.ups.length} ups`,
    );
  }

  const frames = new Map(first.frames.map(({ ink, t }) => [ink, t]));
  const cursors = second.cursors.filter((event) => event.tab === tab);
  const trails = second.trails.filter((event) => event.tab === tab);

  for (const [index, down] of first.downs.entries()) {
    const up = first.ups[index] ?? down.t;
    const id = ids[index] ?? "";
    const moves = first.moves.filter((move) => move.t >= down.t && move.t <= up);

    if (moves.length === 0) {
      throw new Error(`Stroke ${index + 1} has no pointer moves`);
    }

    const lastMove = moves.at(-1) ?? down;
    const firstMove = moves[0] ?? down;
    const start = { x: down.x, y: down.y };
    const end = { x: lastMove.x, y: lastMove.y };

    for (const move of moves) {
      const inkIndex = first.ink.findIndex(
        (event) => event.t >= move.t - 0.5 && Math.hypot(event.x - move.x, event.y - move.y) <= 1,
      );

      const ink = first.ink[inkIndex];

      if (ink === undefined) {
        continue;
      }

      ownDom.push(ink.t - move.t);
      const frame = frames.get(inkIndex);

      if (frame !== undefined) {
        ownFrame.push(frame - move.t);
      }
    }

    const limit =
      index + 1 < first.downs.length ? (first.downs[index + 1]?.t ?? up + 1000) : up + 1000;

    const during = cursors.filter((event) => event.t >= down.t && event.t <= limit);

    for (const move of moves) {
      const wanted = project({ x: move.x, y: move.y }, start, end);

      const found = during.find((event) => {
        const at = project(event, start, end);

        return at.off <= 2 && at.along >= wanted.along - 0.0005;
      });

      if (found) {
        peerAtMove.push(found.t - move.t);
      }
    }

    const trail = trails.find((event) => event.t >= down.t && event.points >= 2);

    if (trail) {
      lineShown.push(trail.t - down.t);
    }

    const saved = second.marks.find((event) => event.id === id);

    if (saved) {
      strokeSaved.push(saved.t - up);
    }

    const moving = cursors.filter((event) => event.t >= firstMove.t && event.t <= lastMove.t);

    if (moving.length >= 2) {
      const firstCursor = moving[0] ?? firstMove;
      const lastCursor = moving.at(-1) ?? firstCursor;
      const span = lastCursor.t - firstCursor.t;

      if (span > 0) {
        frameRates.push(((moving.length - 1) * 1000) / span);
      }

      const gaps = moving.slice(1).map((event, at) => event.t - (moving[at]?.t ?? event.t));
      longestGaps.push(Math.max(...gaps));
    }
  }

  return [
    { name: "own ink in DOM (ms)", values: ownDom },
    { name: "own ink next frame (ms)", values: ownFrame },
    { name: "peer cursor at move (ms)", values: peerAtMove },
    { name: "pen down to unfinished line (ms)", values: lineShown },
    { name: "pen up to saved stroke (ms)", values: strokeSaved },
    { name: "peer cursor frames/s", values: frameRates, higherIsBetter: true },
    { name: "peer cursor longest gap (ms)", values: longestGaps },
  ];
}

export function printTable(rows: ReadonlyArray<Row>): void {
  const width = 38;
  process.stdout.write(
    `${"metric".padEnd(width)}${"median".padStart(10)}${"p95".padStart(10)}${"worst".padStart(10)}\n`,
  );

  for (const row of rows) {
    if (row.values.length === 0) {
      throw new Error(`No samples for ${row.name}`);
    }

    const summary = summarize(row.values, row.higherIsBetter ?? false);
    process.stdout.write(
      `${row.name.padEnd(width)}${cell(summary.median)}${cell(summary.p95)}${cell(summary.worst)}\n`,
    );
  }
}
