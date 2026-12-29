import type { Color, Ink } from "../../www/src/drawing/ink.ts";
import { inkOf, slots } from "./ink.ts";

export type Artist = "Pip" | "Moss" | "Orbit";
type Point = [number, number];

// A seed replays the same drawing. Vary geometry, not just the accent color.
export function sketch(artist: Artist, seed: number): Ink[] {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw new Error("Expected a 32-bit unsigned drawing seed");
  }

  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let n = Math.imul(state ^ (state >>> 15), state | 1);
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61);

    return ((n ^ (n >>> 14)) >>> 0) / 2 ** 32;
  };

  const strokes: Ink[] = [];
  function line([x, y]: Point, [u, v]: Point, color: Color = "white") {
    if (strokes.length >= slots) {
      throw new Error("Drawing exceeds its stroke slots");
    }

    strokes.push(inkOf({ points: [x, y, u, v].map(Math.round), color }));
  }

  function ellipse(
    x: number,
    y: number,
    a: number,
    b: number,
    tilt: number,
    sides: number,
    color: Color,
  ) {
    const point = (i: number): Point => {
      const angle = (2 * Math.PI * i) / sides;
      const u = a * Math.cos(angle);
      const v = b * Math.sin(angle);

      return [
        x + u * Math.cos(tilt) - v * Math.sin(tilt),
        y + u * Math.sin(tilt) + v * Math.cos(tilt),
      ];
    };

    for (let i = 0; i < sides; i++) {
      line(point(i), point(i + 1), color);
    }
  }

  if (artist === "Pip") {
    const spread = 12 + 7 * random();
    const tilt = 0.3 + random() * 0.6;
    const feeler = 7 + random() * 9;
    const depth = 8 + random() * 7;
    line([0, -16], [0, 20]);

    for (const side of [-1, 1]) {
      ellipse(side * spread, -6, spread + 2, depth, -side * tilt, 10, "white");
      ellipse(side * 10, 13, 10, 8, side * tilt, 6, "red");
      line([0, -16], [side * feeler, -31]);
    }
  } else if (artist === "Moss") {
    const bend = 5 + 7 * random();
    const phase = 2 * Math.PI * random();
    const vine = (i: number): Point => [bend * Math.sin(phase + i / 2), 44 - 6 * i];

    for (let i = 0; i < 10; i++) {
      line(vine(i), vine(i + 1));

      if (i % 3 === 1) {
        const [x, y] = vine(i);
        const side = i % 2 ? 1 : -1;
        const tip: Point = [x + side * 15, y - 9];
        const base: Point = [x + side * 6, y];
        line([x, y], tip);
        line(tip, base);
        line(base, [x, y]);
      }
    }

    const [x, y] = vine(10);

    for (let i = 0; i < 5; i++) {
      const angle = phase + (2 * Math.PI * i) / 5;
      ellipse(x + 10 * Math.cos(angle), y + 10 * Math.sin(angle), 10, 5, angle, 4, "red");
    }
  } else if (artist === "Orbit") {
    const radius = 14 + 9 * random();
    ellipse(0, 0, radius, radius, 0, 16, "white");
    ellipse(0, 0, radius + 23, 8, random() - 0.5, 16, "red");

    for (const side of [-1, 1]) {
      const x = side * (31 + random() * 14);
      const y = -side * (30 + random() * 15);
      line([x - 5, y], [x + 5, y]);
      line([x, y - 5], [x, y + 5]);
    }
  } else {
    throw new Error("Unknown artist");
  }

  return strokes;
}
