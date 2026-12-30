import { decode, stroke, type Color, type Ink, type Point, type DrawingTool } from "./ink.ts";
import { viewport } from "./viewport.ts";

export type { Color };

export type Tool = DrawingTool | "select" | "eraser" | "hand";

export type Mark = { id: string; ink: string; writer: string };

/** Where this person is on the drawing, for showing it to others. */
export type Presence = {
  /** In the coordinates of the drawing, whatever the pan and zoom. */
  at: Point;
  tool: Tool;
  color: Color;
  /** True while a stroke or shape is under way. It turns false only after its `save`. */
  drawing: boolean;
};

export type Callbacks = {
  save: (id: string | null, ink: string) => void;
  select: (id: string | null) => void;
  zoom: (percent: number) => void;
  /** Called on each move, without a limit on how often. `null` when the person has left. */
  presence?: ((presence: Presence | null) => void) | undefined;
};

function element<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string> = {},
) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", name);

  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, value);
  }

  return node;
}

const palette: Readonly<Record<Color, string>> = { white: "#f8f8f8", red: "#dc1f3a" };

function tracksFocus(node: Node): node is Document | ShadowRoot {
  return "activeElement" in node;
}

function translate(node: SVGGElement, { x, y }: Point) {
  node.setAttribute("transform", `translate(${x} ${y})`);
}

function createMark(id: string, ink: Ink) {
  const group = element("g", { "data-mark": id, role: "button" });
  const path = element("path", { "data-ink": "" });

  const hit = element("path", {
    stroke: "transparent",
    "stroke-width": "24",
    "vector-effect": "non-scaling-stroke",
    visibility: "hidden",
    "pointer-events": "stroke",
  });

  group.append(path, hit);

  return { id, group, path, hit, ink, value: "", writer: "", number: 0 };
}

type Visible = ReturnType<typeof createMark>;

type Gesture =
  | { kind: "draw"; ink: Ink; path: (end: Point) => string }
  | { kind: "drag"; mark: Visible; start: Point; end: Point }
  | { kind: "erase"; mark: Visible }
  | { kind: "pan"; start: Point };

export function surface(
  svg: SVGSVGElement,
  callbacks: Callbacks,
  initial?: DOMMatrix | SVGSVGElement | null,
  theme: Partial<Record<Color, string>> = {},
) {
  const colors = { ...palette, ...theme };

  function paint(path: SVGPathElement, ink: Ink) {
    path.setAttribute("d", ink.d);
    path.setAttribute("stroke", colors[ink.color]);
    path.setAttribute("stroke-width", String(ink.width));
  }

  const controller = new AbortController();
  const { signal } = controller;
  const view = viewport(svg, callbacks.zoom, initial);
  const visible = new Map<string, Visible>();
  const groups = new WeakMap<EventTarget, Visible>();

  function target(event: Event) {
    const group = event.composedPath().find((node) => groups.has(node));

    return group ? (groups.get(group)?.id ?? null) : null;
  }

  const pointers = new Map<number, Point>();
  let tool: Tool = "select";
  let color: Color = "white";
  let selected: string | null = null;
  let gesture: Gesture | undefined;
  let place: Point | null = null;
  let screen: Point | null = null;
  let pinched = false;

  function tell(next: Point | null, pointer: Point | null = null) {
    if (!next && !place) {
      return;
    }

    place = next && { x: next.x, y: next.y };
    screen = pointer && { x: pointer.x, y: pointer.y };

    callbacks.presence?.(
      place && {
        at: { ...place },
        tool,
        color: gesture?.kind === "draw" ? gesture.ink.color : color,
        drawing: gesture?.kind === "draw",
      },
    );
  }

  function tellAgain() {
    tell(screen ? view.point(screen) : place, screen);
  }

  const layer = element("g", {
    fill: "none",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  });

  const preview = element("path", { "pointer-events": "none" });
  const crosshair = element("g", { "pointer-events": "none", "aria-hidden": "true" });

  for (const [stroke, width] of [
    ["black", "4"],
    [colors.white, "2"],
  ] as const) {
    crosshair.append(
      element("path", { d: "M-9 0H-2M2 0H9M0 -9V-2M0 2V9", stroke, "stroke-width": width }),
    );
  }

  const exit = element("g", { tabindex: "-1", role: "group", "aria-label": "End of drawing" });
  let cursor: Point | undefined;

  const frame = element("rect", {
    "pointer-events": "none",
    stroke: colors.white,
    "stroke-dasharray": "4 4",
    "vector-effect": "non-scaling-stroke",
  });

  svg.replaceChildren(layer, exit);
  svg.style.touchAction = "none";
  svg.style.userSelect = "none";
  svg.tabIndex = -1;
  svg.style.cursor = "default";

  function markTool(mark: Visible) {
    mark.group.tabIndex = tool === "select" ? 0 : -1;
    mark.group.style.cursor = tool === "select" ? "move" : "inherit";
  }

  function outline() {
    const mark = selected === null ? undefined : visible.get(selected);

    if (!mark) {
      frame.remove();

      return;
    }

    const bounds = mark.path.getBBox();
    const pad = mark.ink.width / 2 + 6;
    frame.setAttribute("x", String(bounds.x - pad));
    frame.setAttribute("y", String(bounds.y - pad));
    frame.setAttribute("width", String(bounds.width + 2 * pad));
    frame.setAttribute("height", String(bounds.height + 2 * pad));
    mark.group.append(frame);
  }

  function select(id: string | null) {
    if (selected === id) {
      return;
    }

    if (selected !== null) {
      visible.get(selected)?.group.setAttribute("aria-pressed", "false");
    }

    selected = id;

    if (id !== null) {
      visible.get(id)?.group.setAttribute("aria-pressed", "true");
    }

    outline();
    callbacks.select(id);
  }

  function render(marks: ReadonlyArray<Mark>) {
    const root = svg.getRootNode();
    const active = tracksFocus(root) && root.activeElement;
    const focus = active && groups.get(active)?.group;
    let previous: Element | null = null;
    let number = 0;
    let at = 0;

    for (const { id, writer, ink } of marks) {
      const mark = visible.get(id);

      if (!mark && !ink) {
        at++;
        continue;
      }

      if (mark?.number !== number + 1 || mark.writer !== writer || mark.value !== ink) {
        break;
      }

      previous = mark.group;
      number++;
      at++;
    }

    if (number < visible.size) {
      const present = new Set(marks.map(({ id }) => id));

      for (const [id, mark] of visible) {
        if (!present.has(id)) {
          mark.group.remove();
          visible.delete(id);
        }
      }
    }

    for (let item = marks[at]; item !== undefined; item = marks[++at]) {
      const { id, writer, ink: value } = item;
      const existing = visible.get(id);
      const ink = existing?.value === value ? existing.ink : decode(value);

      if (!ink) {
        existing?.group.remove();
        visible.delete(id);
        continue;
      }

      const mark = existing ?? createMark(id, ink);
      number++;

      if (!existing) {
        visible.set(id, mark);
        groups.set(mark.group, mark);
        mark.group.setAttribute("aria-pressed", "false");
        markTool(mark);
      }

      if (mark.number !== number || mark.ink.color !== ink.color || mark.writer !== writer) {
        mark.number = number;
        mark.group.setAttribute("aria-label", `Stroke ${number}, ${ink.color}, by ${writer}`);
      }

      if (mark.writer !== writer || !existing) {
        mark.writer = writer;
        mark.group.setAttribute("data-writer", writer);
      }

      if (mark.value !== value) {
        mark.ink = ink;
        mark.value = value;
        paint(mark.path, ink);
        mark.hit.setAttribute("d", ink.d);
        translate(
          mark.group,
          gesture?.kind === "drag" && gesture.mark === mark ? gesture.end : ink,
        );
      }

      const next: Element | null = previous ? previous.nextElementSibling : layer.firstElementChild;

      if (next !== mark.group) {
        layer.insertBefore(mark.group, next);
      }

      previous = mark.group;
    }

    if (selected !== null && !visible.has(selected)) {
      select(null);
    } else {
      outline();
    }

    if (focus && svg.ownerDocument.activeElement === svg.ownerDocument.body) {
      (layer.contains(focus) ? focus : svg).focus({ preventScroll: true });
    }
  }

  function cancel() {
    if (gesture?.kind === "pan") {
      svg.style.cursor = "grab";
    }

    if (gesture?.kind === "drag") {
      translate(gesture.mark.group, gesture.mark.ink);
    }

    preview.remove();
    gesture = undefined;
  }

  function begin(next: DrawingTool, start: Point) {
    const path = stroke(next, start);
    const ink = { d: path(start), x: 0, y: 0, color, width: 4 };
    gesture = { kind: "draw", ink, path };
    paint(preview, ink);
    layer.append(preview);
  }

  function leaveKeyboard() {
    if (cursor) {
      cancel();
      cursor = undefined;
      crosshair.remove();
      tell(null);
    }
  }

  function down(event: PointerEvent) {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    leaveKeyboard();
    svg.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, event);

    if (pointers.size > 1) {
      cancel();

      return;
    }

    const start = view.point(event);

    const painted = document
      .elementsFromPoint(event.clientX, event.clientY)
      .find((node) => node.hasAttribute("data-ink") && layer.contains(node));

    const id = painted?.parentElement?.getAttribute("data-mark") ?? target(event);
    const mark = id === null ? undefined : visible.get(id);

    if (tool === "select") {
      (mark?.group ?? svg).focus({ preventScroll: true });
      select(id);

      if (mark) {
        gesture = { kind: "drag", start, mark, end: mark.ink };
      }

      return;
    }

    svg.focus({ preventScroll: true });

    if (tool === "hand") {
      svg.style.cursor = "grabbing";
      gesture = { kind: "pan", start };
    } else if (tool === "eraser") {
      if (mark) {
        gesture = { kind: "erase", mark };
      }
    } else {
      begin(tool, start);
    }
  }

  function move(event: PointerEvent) {
    const before = pointers.get(event.pointerId);

    if (!before) {
      return;
    }

    pointers.set(event.pointerId, event);

    if (pointers.size === 2) {
      const other = [...pointers.values()].find((p) => p !== event);

      if (!other) {
        return;
      }

      const distance = (p: Point) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
      const middle = (p: Point) => ({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
      view.move(view.point(middle(before)), middle(event), distance(event) / distance(before));

      return;
    }

    if (!gesture) {
      return;
    }

    const end = view.point(event);

    switch (gesture.kind) {
      case "pan":
        view.move(gesture.start, event);
        break;
      case "drag": {
        const { mark, start } = gesture;
        gesture.end = { x: mark.ink.x + (end.x - start.x), y: mark.ink.y + (end.y - start.y) };
        translate(mark.group, gesture.end);
        break;
      }

      case "draw":
        for (const sample of event.getCoalescedEvents?.() ?? []) {
          gesture.path(view.point(sample));
        }

        gesture.ink.d = gesture.path(end);
        preview.setAttribute("d", gesture.ink.d);
        break;
      case "erase":
        break;
    }
  }

  function finish(event: PointerEvent) {
    if (!pointers.has(event.pointerId)) {
      return;
    }

    if (event.type === "pointerup") {
      move(event);
    }

    pointers.delete(event.pointerId);
    const action = gesture;
    cancel();

    if (!action || event.type !== "pointerup" || action.kind === "pan") {
      return;
    }

    if (action.kind === "draw") {
      callbacks.save(null, JSON.stringify(action.ink));

      return;
    }

    const { mark } = action;

    if (visible.get(mark.id) !== mark) {
      return;
    }

    if (action.kind === "erase") {
      callbacks.save(mark.id, "");
    } else if (action.end.x !== mark.ink.x || action.end.y !== mark.ink.y) {
      callbacks.save(mark.id, JSON.stringify({ ...mark.ink, ...action.end }));
    }
  }

  function drawKey(event: KeyboardEvent, next: DrawingTool) {
    const step = event.shiftKey ? 40 : 4;
    const point = cursor ?? view.center();

    switch (event.key) {
      case "ArrowLeft":
        point.x -= step;
        break;
      case "ArrowRight":
        point.x += step;
        break;
      case "ArrowUp":
        point.y -= step;
        break;
      case "ArrowDown":
        point.y += step;
        break;
      case "Enter":
        event.preventDefault();

        if (event.repeat) {
          return;
        }

        if (gesture?.kind === "draw") {
          const { ink } = gesture;
          cancel();
          callbacks.save(null, JSON.stringify(ink));

          if (!cursor) {
            return;
          }
        } else {
          begin(next, { ...point });
        }

        break;
      default:
        return;
    }

    event.preventDefault();
    cursor = point;

    if (gesture?.kind === "draw") {
      gesture.ink.d = gesture.path({ ...point });
      preview.setAttribute("d", gesture.ink.d);
    }

    crosshair.setAttribute(
      "transform",
      `translate(${point.x} ${point.y}) scale(${1 / view.scale()})`,
    );
    layer.append(crosshair);
    tell(point);
  }

  function follow(event: PointerEvent) {
    if (!callbacks.presence) {
      return;
    }

    if (pointers.size > 1) {
      pinched = true;
      tell(null);
    } else if (pinched) {
      pinched = pointers.size > 0;
    } else if (event.isPrimary && !cursor) {
      tell(view.point(event), event);
    }
  }

  function leave() {
    pinched &&= pointers.size > 0;

    if (!cursor) {
      tell(null);
    }
  }

  function key(event: KeyboardEvent) {
    if (event.key === "Tab" && !event.shiftKey && event.target === svg && tool === "select") {
      const first = layer.querySelector<SVGGElement>("g[data-mark]");

      if (first) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }

      return;
    }

    if (event.key === "Escape") {
      leaveKeyboard();
      cancel();
      tellAgain();
      select(null);

      if (target(event) !== null) {
        exit.focus({ preventScroll: true });
      }

      return;
    }

    if (
      event.target === svg &&
      !pointers.size &&
      tool !== "select" &&
      tool !== "hand" &&
      tool !== "eraser"
    ) {
      drawKey(event, tool);

      return;
    }

    const id = target(event);

    if (id === null || gesture) {
      return;
    }

    const mark = visible.get(id);

    if (!mark) {
      return;
    }

    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      select(id);

      return;
    }

    if (id !== selected) {
      return;
    }

    const ink = { ...mark.ink };
    const step = event.shiftKey ? 10 : 1;

    switch (event.key) {
      case "ArrowLeft":
        ink.x -= step;
        break;
      case "ArrowRight":
        ink.x += step;
        break;
      case "ArrowUp":
        ink.y -= step;
        break;
      case "ArrowDown":
        ink.y += step;
        break;
      case "Delete":
      case "Backspace":
        event.preventDefault();
        callbacks.save(id, "");

        return;
      default:
        return;
    }

    event.preventDefault();
    callbacks.save(id, JSON.stringify(ink));
  }

  svg.addEventListener("pointerdown", down, { signal });
  svg.addEventListener("pointermove", move, { signal });
  svg.addEventListener("pointerup", finish, { signal });
  svg.addEventListener("pointercancel", finish, { signal });
  svg.addEventListener("lostpointercapture", finish, { signal });
  svg.addEventListener("pointerdown", follow, { signal });
  svg.addEventListener("pointermove", follow, { signal });
  svg.addEventListener("pointerup", follow, { signal });
  svg.addEventListener("pointercancel", leave, { signal });
  svg.addEventListener("pointerleave", leave, { signal });
  window.addEventListener("blur", leave, { signal });
  svg.addEventListener("keydown", key, { signal });
  svg.addEventListener("blur", leaveKeyboard, { signal });
  svg.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();

      if (!pointers.size) {
        view.move(view.point(event), event, Math.exp(-event.deltaY / 500));
      }
    },
    { signal, passive: false },
  );

  return {
    render,
    tool(next: Tool) {
      leaveKeyboard();
      cancel();
      tool = next;

      for (const mark of visible.values()) {
        markTool(mark);
      }

      if (tool !== "select") {
        select(null);
      }

      svg.style.cursor =
        tool === "select"
          ? "default"
          : tool === "hand"
            ? "grab"
            : tool === "eraser"
              ? "cell"
              : "crosshair";
      tellAgain();
    },
    color(next: Color) {
      color = next;
      tellAgain();
    },
    fit() {
      view.fit();
      tellAgain();
    },
    moved: view.moved,
    zoom(factor: number) {
      view.zoom(factor);
      tellAgain();
    },
    dispose() {
      controller.abort();
      view.dispose();
      leaveKeyboard();
      cancel();
      pointers.clear();
      tell(null);
    },
  };
}
