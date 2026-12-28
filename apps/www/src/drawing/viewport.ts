import type { Point } from "./ink.ts";

export function viewport(
  svg: SVGSVGElement,
  report: (percent: number) => void,
  initial?: DOMMatrix | null,
) {
  let center = { x: 0, y: 0 };
  let zoom = 1;
  let scale = 1;
  let resting = { ...center, zoom };

  function resize() {
    const { width, height, left, top } = svg.getBoundingClientRect();

    if (!width || !height) {
      return;
    }

    const fit =
      width < 700 ? Math.min(width / 860, height / 700) : Math.min(width / 1000, height / 600);

    if (initial) {
      zoom = initial.a / fit;
      center = {
        x: (left + width / 2 - initial.e) / initial.a,
        y: (top + height / 2 - initial.f) / initial.a,
      };
      resting = { ...center, zoom };
      report(Math.round(zoom * 100));
      initial = null;
    }

    scale = zoom * fit;
    const w = width / scale;
    const h = height / scale;
    svg.setAttribute("viewBox", `${center.x - w / 2} ${center.y - h / 2} ${w} ${h}`);
  }

  const observer = new ResizeObserver(resize);
  observer.observe(svg);
  resize();

  function point({ x, y }: Point) {
    const rect = svg.getBoundingClientRect();

    return {
      x: center.x + (x - rect.left - rect.width / 2) / scale,
      y: center.y + (y - rect.top - rect.height / 2) / scale,
    };
  }

  function move(anchor: Point, screen: Point, factor = 1) {
    const nextZoom = factor === 1 ? zoom : Math.min(8, Math.max(0.2, zoom * factor));

    if (nextZoom !== zoom) {
      zoom = nextZoom;
      resize();
      report(Math.round(zoom * 100));
    }

    const current = point(screen);

    if (anchor.x === current.x && anchor.y === current.y) {
      return;
    }

    center.x += anchor.x - current.x;
    center.y += anchor.y - current.y;
    resize();
  }

  return {
    point,
    move,
    moved: () => Math.hypot(center.x - resting.x, center.y - resting.y, zoom - resting.zoom) > 1e-9,
    center: () => ({ ...center }),
    scale: () => scale,
    zoom(factor: number) {
      const { left, top, width, height } = svg.getBoundingClientRect();
      move(center, { x: left + width / 2, y: top + height / 2 }, factor);
    },
    fit() {
      initial = null;
      center = { x: 0, y: 0 };
      zoom = 1;
      resting = { ...center, zoom };
      resize();
      report(100);
    },
    dispose: () => observer.disconnect(),
  };
}
