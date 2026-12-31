import type { Point } from "./ink.ts";

export type Shown = Point & { width: number; height: number; scale: number };

export function viewport(
  svg: SVGSVGElement,
  report: (percent: number) => void,
  follow: (shown: Shown) => void,
  initial?: DOMMatrix | SVGSVGElement | null,
) {
  const reference = initial && "getScreenCTM" in initial ? initial : null;
  let matrix = initial && "a" in initial ? initial : null;
  let center = { x: 0, y: 0 };
  let zoom = 1;
  let scale = 1;
  let resting = { ...center, zoom };
  let placed = { width: 0, height: 0 };

  const moved = () =>
    Math.hypot(center.x - resting.x, center.y - resting.y, zoom - resting.zoom) > 1e-9;

  function adopt(next: DOMMatrix, { left, top, width, height }: DOMRect, fit: number) {
    zoom = next.a / fit;
    center = {
      x: (left + width / 2 - next.e) / next.a,
      y: (top + height / 2 - next.f) / next.a,
    };
    resting = { ...center, zoom };
  }

  function place(rect: DOMRect, hold?: { anchor: Point; screen: Point }, notify = true): DOMRect {
    const { width, height, left, top } = rect;

    if (!width || !height) {
      return rect;
    }

    const frame = reference?.getScreenCTM();

    const fit =
      frame?.a ??
      (width < 700 ? Math.min(width / 860, height / 700) : Math.min(width / 1000, height / 600));

    const initialMatrix = matrix !== null;

    if (matrix) {
      adopt(matrix, rect, fit);
      matrix = null;
    }

    if (hold) {
      const { anchor, screen } = hold;
      center = {
        x: anchor.x - (screen.x - left - width / 2) / (zoom * fit),
        y: anchor.y - (screen.y - top - height / 2) / (zoom * fit),
      };
    }

    const followsFrame = frame && !moved();

    if (followsFrame) {
      adopt(frame, rect, fit);
    }

    if (notify && (initialMatrix || followsFrame)) {
      report(Math.round(zoom * 100));
      const next = svg.getBoundingClientRect();

      if (
        next.width !== width ||
        next.height !== height ||
        next.left !== left ||
        next.top !== top
      ) {
        return place(next, hold, false);
      }
    }

    scale = zoom * fit;
    const w = width / scale;
    const h = height / scale;
    const x = center.x - w / 2;
    const y = center.y - h / 2;
    svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
    placed = { width, height };
    follow({ x, y, width: w, height: h, scale });

    return rect;
  }

  const resize = () => place(svg.getBoundingClientRect());

  const observer = new ResizeObserver(resize);
  observer.observe(svg);
  resize();

  function at({ x, y }: Point, rect: DOMRect) {
    return {
      x: center.x + (x - rect.left - rect.width / 2) / scale,
      y: center.y + (y - rect.top - rect.height / 2) / scale,
    };
  }

  function point(screen: Point) {
    const rect = svg.getBoundingClientRect();

    const resizedUnheard = rect.width !== placed.width || rect.height !== placed.height;

    return at(screen, resizedUnheard ? place(rect) : rect);
  }

  function move(anchor: Point, screen: Point, factor = 1, rect = svg.getBoundingClientRect()) {
    const nextZoom = factor === 1 ? zoom : Math.min(8, Math.max(0.2, zoom * factor));
    let shown = anchor;
    let now = rect;

    if (nextZoom !== zoom) {
      zoom = nextZoom;
      place(rect, { anchor, screen });
      shown = at(screen, rect);
      report(Math.round(zoom * 100));
      now = svg.getBoundingClientRect();
    }

    const current = at(screen, now);

    if (
      shown.x !== current.x ||
      shown.y !== current.y ||
      now.width !== rect.width ||
      now.height !== rect.height
    ) {
      place(now, { anchor, screen });
    }
  }

  return {
    point,
    move,
    moved,
    center: () => ({ ...center }),
    scale: () => scale,
    zoom(factor: number) {
      const rect = svg.getBoundingClientRect();
      const { left, top, width, height } = rect;
      move(center, { x: left + width / 2, y: top + height / 2 }, factor, rect);
    },
    fit() {
      matrix = null;
      center = { x: 0, y: 0 };
      zoom = 1;
      resting = { ...center, zoom };
      resize();
      report(100);
    },
    dispose: () => observer.disconnect(),
  };
}
