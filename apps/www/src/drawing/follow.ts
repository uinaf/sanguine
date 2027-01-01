import type { Point } from "@sanguine.build/client/editor";

import { paper } from "./controls.ts";

export type Box = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

/** Puts a place of the drawing at a place of the window. Says no while the person draws or moves. */
export type Look = (at: Point, screen: Point, factor: number) => boolean;

const glideMs = 450;
const margin = 24;
const smallest = 0.4;

const middle = ({ x, y, width, height }: Box): Point => ({ x: x + width / 2, y: y + height / 2 });

const ease = (part: number): number => 1 - (1 - part) ** 3;

function around(boxes: ReadonlyArray<Box>): Box {
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));

  return {
    ...{ x, y },
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

function wayInto(from: number, length: number, start: number, room: number): number {
  return Math.max(0, start - from) + Math.min(0, start + room - from - length);
}

/**
 * Keeps the agents that this person added in view, until the person touches the drawing. `free` is the
 * part of the window that no tool covers.
 */
export function follower(look: Look, free: () => Box) {
  const places = new Map<string, Box>();
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let isFollowing = false;
  let frame: number | undefined;

  function halt(): void {
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
  }

  function leave(): void {
    halt();
    isFollowing = false;
    places.clear();
  }

  for (const kind of ["pointerdown", "wheel", "keydown"] as const) {
    paper.addEventListener(kind, leave, { passive: true });
  }

  document.querySelector("#zoom")?.addEventListener("click", leave);

  function glide(to: Point, scale: number): void {
    halt();

    const { x, y, width } = paper.viewBox.baseVal;
    const from = { x: x + width / 2, y: y + paper.viewBox.baseVal.height / 2 };
    const first = paper.clientWidth / width;
    const screen = { x: paper.clientWidth / 2, y: paper.clientHeight / 2 };
    const began = performance.now();

    const step = () => {
      const part = reduced.matches ? 1 : Math.min(1, (performance.now() - began) / glideMs);
      const way = ease(part);
      const now = paper.clientWidth / paper.viewBox.baseVal.width;
      const next = first * (scale / first) ** way;
      const at = { x: from.x + (to.x - from.x) * way, y: from.y + (to.y - from.y) * way };

      frame = undefined;

      if (!look(at, screen, next / now)) {
        leave();
      } else if (part < 1) {
        frame = requestAnimationFrame(step);
      }
    };

    frame = requestAnimationFrame(step);
  }

  function show(newest: Box): void {
    const view = paper.viewBox.baseVal;
    const scale = paper.clientWidth / view.width;
    const room = free();

    if (Math.min(room.width, room.height) < 4 * margin) {
      return;
    }

    const all = around([...places.values()]);

    const fits = (box: Box) =>
      Math.min((room.width - 2 * margin) / box.width, (room.height - 2 * margin) / box.height);

    const wanted = fits(all) < scale * smallest ? newest : all;
    const next = Math.min(scale, fits(wanted));
    const center = middle(view);

    const left = (wanted.x - center.x) * next + paper.clientWidth / 2;
    const top = (wanted.y - center.y) * next + paper.clientHeight / 2;
    const across = wayInto(left, wanted.width * next, room.x + margin, room.width - 2 * margin);
    const down = wayInto(top, wanted.height * next, room.y + margin, room.height - 2 * margin);

    if (next < scale || across !== 0 || down !== 0) {
      glide({ x: center.x - across / next, y: center.y - down / next }, next);
    }
  }

  return {
    start(): void {
      isFollowing = true;
    },
    place(agent: string, box: Box): void {
      if (isFollowing) {
        places.set(agent, box);
        show(box);
      }
    },
    forget(agent: string): void {
      places.delete(agent);
    },
    leave,
  };
}
