import type { Point } from "@sanguine.build/client/editor";
import { instance, is } from "valibot";

const grid = 24;

function readView(svg: SVGSVGElement) {
  const { x, y, width } = svg.viewBox.baseVal;
  const scale = width > 0 ? svg.clientWidth / width : 0;

  return { x, y, scale };
}

export function toCanvas(svg: SVGSVGElement, client: Point): Point {
  const { x, y, scale } = readView(svg);
  const { left, top, width } = svg.getBoundingClientRect();
  const perUnit = (scale * width) / svg.clientWidth;

  return { x: x + (client.x - left) / perUnit, y: y + (client.y - top) / perUnit };
}

/** Keeps the layer of HTML and the grid on the drawing while it moves and zooms. */
export function follow(svg: SVGSVGElement, layer: HTMLElement): () => void {
  function show(): void {
    const { x, y, scale } = readView(svg);

    if (scale === 0) {
      return;
    }

    const left = -x * scale;
    const top = -y * scale;
    const step = (grid * scale) / 2 ** Math.round(Math.log2(scale));

    layer.style.transform = `translate(${left}px, ${top}px) scale(${scale})`;
    layer.style.setProperty("--sanguine-left", `${left}px`);
    layer.style.setProperty("--sanguine-top", `${top}px`);
    layer.style.setProperty("--sanguine-scale", String(scale));
    layer.style.visibility = "visible";
    svg.style.backgroundPosition = `${left}px ${top}px`;
    svg.style.backgroundSize = `${step}px ${step}px`;
  }

  function wheel(event: WheelEvent): void {
    const { target } = event;

    if (
      event.defaultPrevented ||
      (is(instance(HTMLElement), target) && target.isContentEditable) ||
      (is(instance(Element), target) && target.closest("textarea, input, select"))
    ) {
      return;
    }

    event.preventDefault();
    svg.dispatchEvent(new WheelEvent(event.type, event));
  }

  const watcher = new MutationObserver(show);

  watcher.observe(svg, { attributeFilter: ["viewBox"] });
  layer.addEventListener("wheel", wheel, { passive: false });
  show();

  return () => {
    watcher.disconnect();
    layer.removeEventListener("wheel", wheel);
  };
}
