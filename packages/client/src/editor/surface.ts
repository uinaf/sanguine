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
  /**
   * One move or erase of several selected marks. Save all of it or nothing. Without it, `save` gets
   * each mark on its own, so some of them can fail and each one can be its own step to undo.
   */
  saveAll?: ((changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) => void) | undefined;
  /** The selected mark, and `null` while none or several are selected. */
  select: (id: string | null) => void;
  zoom: (percent: number) => void;
  /** True when a stroke or shape starts, false when its preview ends, also on cancellation. */
  strokePreview?: ((active: boolean) => void) | undefined;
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
    "pointer-events": "stroke",
  });

  group.append(path, hit);

  return { id, group, path, hit, ink, value: "", writer: "", number: 0 };
}

type Visible = ReturnType<typeof createMark>;

const shift = (ink: Ink, by: Point): Ink => ({ ...ink, x: ink.x + by.x, y: ink.y + by.y });

function isInside({ path, ink }: Visible, one: Point, other: Point) {
  const { x, y, width, height } = path.getBBox();
  const left = x + ink.x;
  const top = y + ink.y;

  return (
    left >= Math.min(one.x, other.x) &&
    left + width <= Math.max(one.x, other.x) &&
    top >= Math.min(one.y, other.y) &&
    top + height <= Math.max(one.y, other.y)
  );
}

const arrows: ReadonlyMap<string, Point> = new Map([
  ["ArrowLeft", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
  ["ArrowUp", { x: 0, y: -1 }],
  ["ArrowDown", { x: 0, y: 1 }],
]);

type Gesture =
  | { kind: "draw"; ink: Ink; path: (end: Point) => string }
  | {
      kind: "drag";
      marks: ReadonlySet<Visible>;
      start: Point;
      by: Point;
      pressed: Visible | null;
    }
  | { kind: "nudge"; marks: ReadonlySet<Visible>; by: Point; held: Set<string> }
  | { kind: "marquee"; start: Point; end: Point }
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
  const selected = new Map<string, SVGRectElement>();
  let reported: string | null = null;
  let gesture: Gesture | undefined;
  let place: Point | null = null;
  let screen: Point | null = null;
  let pinched = false;
  let isRendering = false;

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

  const dashed = () =>
    element("rect", {
      "pointer-events": "none",
      stroke: colors.white,
      "stroke-dasharray": "4 4",
      "vector-effect": "non-scaling-stroke",
    });

  const marquee = dashed();

  svg.replaceChildren(layer, exit);
  svg.style.touchAction = "none";
  svg.style.userSelect = "none";
  svg.tabIndex = -1;
  svg.style.cursor = "default";

  function markTool(mark: Visible) {
    mark.group.tabIndex = tool === "select" ? 0 : -1;
    mark.group.style.cursor = tool === "select" ? "move" : "inherit";
  }

  function outline(mark: Visible) {
    const frame = selected.get(mark.id);

    if (!frame) {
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

  function select(ids: ReadonlyArray<string>) {
    const next = new Set(ids);

    for (const [id, frame] of selected) {
      if (!next.has(id) || !visible.has(id)) {
        frame.remove();
        selected.delete(id);
        visible.get(id)?.group.setAttribute("aria-pressed", "false");
      }
    }

    for (const id of next) {
      const mark = visible.get(id);

      if (mark && !selected.has(id)) {
        selected.set(id, dashed());
        mark.group.setAttribute("aria-pressed", "true");
        outline(mark);
      }
    }

    const [first = null] = selected.keys();
    const only = selected.size === 1 ? first : null;

    if (only !== reported) {
      reported = only;
      callbacks.select(only);
    }
  }

  function toggle(id: string) {
    const others = [...selected.keys()].filter((other) => other !== id);
    select(selected.has(id) ? others : [...others, id]);
  }

  function saveMarks(marks: Iterable<Visible>, change: (ink: Ink) => string) {
    const present = [...marks].filter((mark) => visible.get(mark.id) === mark);

    if (callbacks.saveAll && present.length > 1) {
      callbacks.saveAll(present.map(({ id, ink }) => ({ id, ink: change(ink) })));

      return;
    }

    for (const mark of present) {
      if (signal.aborted) {
        return;
      }

      if (visible.get(mark.id) === mark) {
        callbacks.save(mark.id, change(mark.ink));
      }
    }
  }

  function settle(mark: Visible) {
    const by = gesture && "by" in gesture && gesture.marks.has(mark) ? gesture.by : { x: 0, y: 0 };
    translate(mark.group, shift(mark.ink, by));
  }

  function selection() {
    return new Set([...selected.keys()].flatMap((id) => visible.get(id) ?? []));
  }

  function commit() {
    if (gesture?.kind === "nudge") {
      commitMove();
    }
  }

  function commitMove() {
    if (gesture?.kind !== "nudge" && gesture?.kind !== "drag") {
      return;
    }

    const { marks, by } = gesture;
    cancel();

    if (!signal.aborted && (by.x || by.y)) {
      saveMarks(marks, (ink) => JSON.stringify(shift(ink, by)));
    }
  }

  function activeElement() {
    const root = svg.getRootNode();

    return tracksFocus(root) ? root.activeElement : null;
  }

  function render(marks: ReadonlyArray<Mark>) {
    const isNested = isRendering;
    isRendering = true;

    try {
      show(marks);
    } finally {
      isRendering = isNested;
    }

    if (!isNested && gesture?.kind === "nudge" && !svg.contains(activeElement())) {
      commit();
    }
  }

  function show(marks: ReadonlyArray<Mark>) {
    const active = activeElement();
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
        settle(mark);
        outline(mark);
      }

      const next: Element | null = previous ? previous.nextElementSibling : layer.firstElementChild;

      if (next !== mark.group) {
        layer.insertBefore(mark.group, next);
      }

      previous = mark.group;
    }

    select([...selected.keys()]);

    if (focus && svg.ownerDocument.activeElement === svg.ownerDocument.body) {
      (layer.contains(focus) ? focus : svg).focus({ preventScroll: true });
    }
  }

  function cancel() {
    const wasDrawing = gesture?.kind === "draw";

    if (gesture?.kind === "pan") {
      svg.style.cursor = "grab";
    }

    if (gesture && "by" in gesture) {
      for (const mark of gesture.marks) {
        translate(mark.group, mark.ink);
      }
    }

    marquee.remove();
    preview.remove();
    gesture = undefined;

    if (wasDrawing) {
      callbacks.strokePreview?.(false);
    }
  }

  function begin(next: DrawingTool, start: Point) {
    const path = stroke(next, start);
    const ink = { d: path(start), x: 0, y: 0, color, width: 4 };
    gesture = { kind: "draw", ink, path };
    paint(preview, ink);
    layer.append(preview);
    callbacks.strokePreview?.(true);
  }

  function drawMarquee(start: Point, end: Point) {
    marquee.setAttribute("x", String(Math.min(start.x, end.x)));
    marquee.setAttribute("y", String(Math.min(start.y, end.y)));
    marquee.setAttribute("width", String(Math.abs(end.x - start.x)));
    marquee.setAttribute("height", String(Math.abs(end.y - start.y)));
    layer.append(marquee);
  }

  function press(mark: Visible | undefined, start: Point, isAdding: boolean) {
    if (!mark) {
      if (!isAdding) {
        select([]);
      }

      svg.focus({ preventScroll: true });
      gesture = { kind: "marquee", start, end: start };

      return;
    }

    if (isAdding) {
      toggle(mark.id);
    } else if (!selected.has(mark.id)) {
      select([mark.id]);
    }

    if (!selected.has(mark.id)) {
      svg.focus({ preventScroll: true });

      return;
    }

    mark.group.focus({ preventScroll: true });
    const pressed = isAdding ? null : mark;
    gesture = { kind: "drag", start, marks: selection(), by: { x: 0, y: 0 }, pressed };
  }

  function leaveKeyboard() {
    if (cursor) {
      cancel();
      cursor = undefined;
      crosshair.remove();
      tell(null);
    }
  }

  function hit(event: PointerEvent) {
    const painted = document
      .elementsFromPoint(event.clientX, event.clientY)
      .find((node) => node.hasAttribute("data-ink") && layer.contains(node));

    return painted?.parentElement?.getAttribute("data-mark") ?? target(event);
  }

  function down(event: PointerEvent) {
    const id = hit(event);
    commit();

    if (event.button !== 0 || signal.aborted) {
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
    const mark = id === null ? undefined : visible.get(id);

    if (tool === "select") {
      press(mark, start, event.shiftKey);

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
        const { marks, start } = gesture;
        gesture.by = { x: end.x - start.x, y: end.y - start.y };
        marks.forEach(settle);

        break;
      }

      case "marquee":
        gesture.end = end;
        drawMarquee(gesture.start, end);
        break;

      case "draw":
        for (const sample of event.getCoalescedEvents?.() ?? []) {
          gesture.path(view.point(sample));
        }

        gesture.ink.d = gesture.path(end);
        preview.setAttribute("d", gesture.ink.d);
        break;
      case "erase":
      case "nudge":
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

    if (gesture?.kind === "nudge") {
      return;
    }

    const action = gesture;
    cancel();

    if (!action || event.type !== "pointerup" || action.kind === "pan") {
      return;
    }

    if (action.kind === "draw") {
      callbacks.save(null, JSON.stringify(action.ink));

      return;
    }

    if (action.kind === "marquee") {
      const { start, end } = action;
      const inside = [...visible.values()].filter((mark) => isInside(mark, start, end));
      select([...selected.keys(), ...inside.map(({ id }) => id)]);
    } else if (action.kind === "erase") {
      saveMarks([action.mark], () => "");
    } else if (action.by.x || action.by.y) {
      saveMarks(action.marks, (ink) => JSON.stringify(shift(ink, action.by)));
    } else if (action.pressed) {
      select([action.pressed.id]);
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

  function nudge(event: KeyboardEvent, { x, y }: Point) {
    event.preventDefault();

    if (gesture?.kind !== "nudge") {
      gesture = { kind: "nudge", marks: selection(), by: { x: 0, y: 0 }, held: new Set() };
    }

    const step = event.shiftKey ? 10 : 1;
    const { by, marks, held } = gesture;
    held.add(event.code);
    gesture.by = { x: by.x + x * step, y: by.y + y * step };
    marks.forEach(settle);
  }

  function keyUp(event: KeyboardEvent) {
    if (gesture?.kind !== "nudge") {
      return;
    }

    gesture.held.delete(event.code);

    if (!gesture.held.size || event.key === "Meta") {
      commit();
    }
  }

  function key(event: KeyboardEvent) {
    const arrow = arrows.get(event.key);
    const activate = event.key === "Enter" || event.key === " ";

    if (activate && event.repeat && target(event) !== null) {
      event.preventDefault();

      return;
    }

    if (!arrow && event.key !== "Shift" && event.key !== "Escape") {
      commit();

      if (signal.aborted) {
        return;
      }
    }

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
      select([]);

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

    if ((gesture && gesture.kind !== "nudge") || (id === null && event.target !== svg)) {
      return;
    }

    if (id !== null && activate) {
      event.preventDefault();

      if (event.shiftKey) {
        toggle(id);
      } else {
        select([id]);
      }

      return;
    }

    if (id === null ? !selected.size : !selected.has(id)) {
      return;
    }

    if (arrow) {
      nudge(event, arrow);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      saveMarks(selection(), () => "");
    }
  }

  function leaveFocus({ relatedTarget }: FocusEvent) {
    const staysHere =
      relatedTarget !== null &&
      (relatedTarget === svg || relatedTarget === exit || groups.has(relatedTarget));

    if (!isRendering && !staysHere) {
      commit();
    }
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
  svg.addEventListener("keyup", keyUp, { signal });
  svg.addEventListener("focusout", leaveFocus, { signal });
  window.addEventListener("blur", commit, { signal });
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
    commitMove,
    tool(next: Tool) {
      commit();
      leaveKeyboard();
      cancel();
      tool = next;

      for (const mark of visible.values()) {
        markTool(mark);
      }

      if (tool !== "select") {
        select([]);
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
