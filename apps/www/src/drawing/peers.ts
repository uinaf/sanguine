import { type Peer, presenceLimits } from "@sanguine.build/client/drawing";

import { agentIn } from "./agents.ts";
import { paper } from "./controls.ts";

type Point = Peer["at"];

const ns = "http://www.w3.org/2000/svg";

const glideMs = presenceLimits.sampleMs + 8;

const patienceMs = 80;
const settleMs = 160;

const mostAhead = 16;
const epsilon = 0.01;
const distance = (one: Point, other: Point) => Math.hypot(one.x - other.x, one.y - other.y);
const peerMarkup = `<polyline fill="none" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></polyline><g><g><path d="M0 0L6 18L9 10L17 8Z"></path><text x="15" y="23" font-size="13" paint-order="stroke" stroke="#090909" stroke-width="4"></text></g></g>`;

const round = (value: number) => Math.round(value * 100) / 100;

const lengthOf = (path: ReadonlyArray<Point>) =>
  path.slice(1).reduce((total, point, index) => total + distance(point, path[index] ?? point), 0);

function aheadOf(before: Point, at: Point, ms: number): Point {
  const way = distance(before, at);
  const scale = paper.viewBox.baseVal.width / paper.clientWidth;
  const far = Math.min((way * glideMs) / Math.max(presenceLimits.sampleMs, ms), mostAhead * scale);
  const part = way > epsilon ? far / way : 0;

  return { x: at.x + (at.x - before.x) * part, y: at.y + (at.y - before.y) * part };
}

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
  const items = new Map<string, Item>();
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
    const name = cursor.querySelector("text") ?? cursor;
    cursor.setAttribute("data-peer", tab);
    const none: ReadonlyArray<Point> = [];
    const still = { at: { x: 0, y: 0 }, aside: { x: 0, y: 0 } };

    const item = {
      ...{ trail, cursor, name, line: none, points: none, heard: 0, start: 0, takes: 0 },
      ...{ length: 0, from: 0, to: 0, passed: 0, ...still },
    };

    items.set(tab, item);
    resize();

    return item;
  }

  type Item = ReturnType<typeof make>;

  function move(item: Item, now: number) {
    if (item.to > item.length && now >= item.start + item.takes + patienceMs) {
      item.start = now;
      item.from = item.to;
      item.to = item.length;
      item.aside = { x: 0, y: 0 };
      item.takes = settleMs;
    }

    const time = Math.min(1, Math.max(0, (now - item.start) / item.takes));
    const part = item.takes === settleMs ? time * time * (3 - 2 * time) : time;
    const { at, index } = pointAt(item.line, item.from + (item.to - item.from) * part);
    const { x, y } = item.aside;

    item.at = { x: at.x + x * (1 - part), y: at.y + y * (1 - part) };
    item.passed = index;

    return part < 1 || item.to > item.length;
  }

  function draw({ at, line, points, passed, cursor, trail }: Item) {
    put(cursor, "transform", `translate(${round(at.x)} ${round(at.y)})`);

    const isOnLine = line[0] === points[0];
    const shown = isOnLine ? points.slice(0, passed) : [...points];
    const last = shown.at(-1);

    if (isOnLine && last !== undefined && distance(at, last) > epsilon) {
      shown.push(at);
    }

    put(trail, "points", shown.map(({ x, y }) => `${round(x)},${round(y)}`).join(" "));
  }

  function step() {
    frame = undefined;
    const now = performance.now();
    let moving = false;

    for (const item of items.values()) {
      moving = move(item, now) || moving;
      draw(item);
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
      const color = peer.color === "red" ? "#ff5265" : "#f8f8f8";
      const points = peer.trail;
      const end = points.at(-1);
      const follows = end !== undefined && distance(end, peer.at) <= epsilon;
      put(item.trail, "stroke", color);
      put(item.cursor, "fill", color);

      const name = agentIn(peer.writer) ?? peer.writer;

      if (item.name.textContent !== name) {
        item.name.textContent = name;
      }

      const now = performance.now();
      const { at } = peer;
      const before = item.line[item.line.length - 2] ?? at;
      const ahead = jump ? at : aheadOf(before, at, now - item.heard);

      move(item, now);

      const was = jump ? at : item.at;

      item.points = points;
      item.line = [...(follows ? points : [was, at]), ahead];
      item.length = lengthOf(item.line.slice(0, -1));
      const passed = (was.x - at.x) * (ahead.x - at.x) + (was.y - at.y) * (ahead.y - at.y) > 0;
      const away = distance(was, at);
      const isPast = passed && away > distance(at, ahead);

      item.to = item.length + (isPast ? 0 : distance(at, ahead));
      item.takes = isPast ? settleMs : glideMs;
      item.from = Math.min(item.to, Math.max(0, item.length + (passed ? away : -away)));

      const start = pointAt(item.line, item.from).at;

      item.aside = { x: was.x - start.x, y: was.y - start.y };
      item.heard = now;
      item.start = now;

      if (jump) {
        move(item, now);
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
