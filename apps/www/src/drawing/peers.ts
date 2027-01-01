import type { Peer } from "@sanguine.build/client/drawing";

import { agentIn } from "./agents.ts";
import { paper } from "./controls.ts";

type Point = Peer["at"];

const ns = "http://www.w3.org/2000/svg";
const smoothingMs = 33;
const epsilon = 0.01;
const personColor = "#92c8ff";
const distance = (one: Point, other: Point) => Math.hypot(one.x - other.x, one.y - other.y);
const peerMarkup = `<polyline fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></polyline><g><g><path d="M0 0L6 18L9 10L17 8Z" stroke="#090909"></path><rect x="14" y="20" height="24" rx="5"></rect><text x="23" y="36.5" font-size="13" font-weight="600" fill="#090909"></text></g></g>`;

function put(node: Element, name: string, value: string) {
  if (node.getAttribute(name) !== value) {
    node.setAttribute(name, value);
  }
}

function pointAt(path: ReadonlyArray<Point>, length: number) {
  let left = length;
  let last = path[0] ?? { x: 0, y: 0 };

  for (let index = 1; index < path.length; index += 1) {
    const point = path[index] ?? last;
    const dx = point.x - last.x;
    const dy = point.y - last.y;
    const segment = Math.hypot(dx, dy);

    if (segment > epsilon && left <= segment) {
      return {
        at: { x: last.x + (dx * left) / segment, y: last.y + (dy * left) / segment },
        index,
      };
    }

    left -= segment;
    last = point;
  }

  return { at: last, index: path.length };
}

export function peersLayer() {
  const overlay = document.createElementNS(ns, "svg");
  overlay.id = "peers";
  overlay.setAttribute("aria-hidden", "true");
  paper.after(overlay);
  const items = new Map<string, ReturnType<typeof make>>();
  let drawn: ReadonlyArray<Peer> = [];
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame: number | undefined;

  function resize() {
    const view = paper.getAttribute("viewBox");

    if (view !== null) {
      put(overlay, "viewBox", view);
    }

    const scale = paper.viewBox.baseVal.width / paper.clientWidth;

    if (Number.isFinite(scale) && scale > 0) {
      for (const badge of overlay.querySelectorAll("[data-peer] > g")) {
        put(badge, "transform", `scale(${scale})`);
      }
    }
  }

  const observer = new MutationObserver(resize);
  observer.observe(paper, { attributes: true, attributeFilter: ["viewBox"] });
  resize();

  function make(tab: string) {
    overlay.insertAdjacentHTML("beforeend", peerMarkup);
    const cursor = overlay.lastElementChild ?? overlay;
    const trail = cursor.previousElementSibling ?? cursor;
    const tag = cursor.querySelector("rect") ?? cursor;
    const name = cursor.querySelector("text");
    cursor.setAttribute("data-peer", tab);
    const line: ReadonlyArray<Point> = [];
    const points: ReadonlyArray<Point> = [];
    const item = { trail, cursor, tag, name, line, points, length: 0, shown: 0, base: 0, start: 0 };
    items.set(tab, item);
    resize();

    return item;
  }

  function draw(item: ReturnType<typeof make>) {
    const at = pointAt(item.line, item.shown).at;
    put(item.cursor, "transform", `translate(${at.x} ${at.y})`);
    const shown = item.line === item.points ? item.shown : Number.POSITIVE_INFINITY;
    const { at: tip, index } = pointAt(item.points, shown);
    const points = item.points.slice(0, index).map(({ x, y }) => `${x},${y}`);
    const last = item.points[index - 1];

    if (last !== undefined && distance(tip, last) > epsilon) {
      points.push(`${Math.round(tip.x * 100) / 100},${Math.round(tip.y * 100) / 100}`);
    }

    put(item.trail, "points", points.join(" "));
  }

  function step() {
    frame = undefined;
    const now = performance.now();
    let moving = false;

    for (const item of items.values()) {
      const progress = Math.min(1, Math.max(0, (now - item.start) / smoothingMs));
      item.shown = progress >= 1 ? item.length : item.base + (item.length - item.base) * progress;
      draw(item);
      moving = moving || progress < 1;
    }

    frame = moving ? requestAnimationFrame(step) : undefined;
  }

  function render(peers: ReadonlyArray<Peer>) {
    for (const [tab, item] of items) {
      if (peers.some((peer) => peer.tab === tab)) {
        continue;
      }

      item.cursor.remove();
      item.trail.remove();
      items.delete(tab);
    }

    for (const peer of peers.filter((one) => !drawn.includes(one))) {
      const jump = !items.has(peer.tab) || reduced.matches;
      const item = items.get(peer.tab) ?? make(peer.tab);
      const agent = agentIn(peer.writer);
      const color = peer.color === "red" ? "#ff5265" : "#f8f8f8";
      const points = peer.trail;
      const end = points.at(-1);
      const follows = end !== undefined && distance(end, peer.at) <= epsilon;
      put(item.trail, "stroke", color);
      put(item.cursor, "fill", agent === undefined ? personColor : "#f8f8f8");

      const name = agent === undefined ? peer.writer : `${agent} · agent`;

      if (item.name !== null && item.name.textContent !== name) {
        item.name.textContent = name;
        put(item.tag, "width", String(Math.ceil(item.name.getComputedTextLength()) + 18));
      }

      const was = jump ? peer.at : pointAt(item.line, item.shown).at;
      item.points = points;
      item.line = follows ? points : [was, peer.at];
      item.length = item.line
        .slice(1)
        .reduce((total, point, index) => total + distance(point, item.line[index] ?? point), 0);
      item.base = Math.max(0, item.length - distance(was, peer.at));
      item.shown = item.base;
      item.start = performance.now();

      if (item.base === item.length) {
        draw(item);
      } else {
        frame ??= requestAnimationFrame(step);
      }
    }

    drawn = peers;
  }

  return {
    render,
    close() {
      if (frame !== undefined) {
        cancelAnimationFrame(frame);
      }

      observer.disconnect();
      overlay.remove();
    },
  };
}
