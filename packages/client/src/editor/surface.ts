import { instance, is } from "valibot";

import { decode, stroke, type Color, type Ink, type Point, type DrawingTool } from "./ink.ts";
import { canResize, resize, type Corner } from "./resize.ts";
import { viewport, type Shown } from "./viewport.ts";

export type { Color };

export type Tool = DrawingTool | "select" | "eraser" | "hand";

export type Mark = { id: string; ink: string; writer: string };

export type Box = { x: number; y: number; width: number; height: number };

/**
 * An HTML item that the app renders in the layer above the drawing. Its element carries `data-item`
 * with the same id. The surface selects, drags and focuses it; the app moves and removes it.
 */
export type Item = {
  id: string;
  /** In the coordinates of the drawing. */
  box: Box;
  /** The item that contains this one, or `null` at the top. */
  parent?: string | null | undefined;
  /** Moves the item to this point of the drawing. Without `change`, the surface calls this. */
  move?: ((at: Point) => void) | undefined;
  /** Removes the item. Without `change`, Delete calls this. */
  remove?: (() => void) | undefined;
};

/** One part of a change that touches marks and items together. */
export type Change =
  | { readonly kind: "ink"; readonly id: string | null; readonly ink: string }
  | { readonly kind: "move"; readonly id: string; readonly to: Point }
  | { readonly kind: "remove"; readonly id: string };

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
  /**
   * One draw, move, erase or delete of marks and items together. Save all of it or nothing. When
   * given, `save`, `saveAll` and the item callbacks are not used for these actions.
   */
  change?: ((changes: ReadonlyArray<Change>) => void) | undefined;
  /** Called when a drag or nudge begins, with every selected mark and item id. */
  grab?: ((ids: ReadonlyArray<string>) => void) | undefined;
  /** Called when that gesture ends, after `change` has its final change. */
  letGo?: ((ids: ReadonlyArray<string>) => void) | undefined;
  /**
   * Copies of the selected marks, for Ctrl+D or Command+D. Add all of them or none, and give their ids in
   * the same order at once, or none when you add nothing. The next `render` that has them selects them.
   * Without it, these keys stay with the browser.
   */
  addAll?: ((inks: ReadonlyArray<string>) => ReadonlyArray<string>) | undefined;
  /** The only selected mark or item, and `null` while none or several are selected. */
  select: (id: string | null) => void;
  zoom: (percent: number) => void;
  /** True when a stroke or shape starts, false when its preview ends, also on cancellation. */
  strokePreview?: ((active: boolean) => void) | undefined;
  /** Called on each move, without a limit on how often. `null` when the person has left. */
  presence?: ((presence: Presence | null) => void) | undefined;
  /**
   * The selected marks and items, and every item inside a moved item, while the pointer drags them,
   * and how far they are from where the drag began, in the coordinates of the drawing. Called on each
   * move, without a limit on how often. `null` ends the drag: after its `save` or `saveAll` has
   * returned, or at once when the person gives it up.
   */
  drag?: ((ids: ReadonlyArray<string>, by: Point | null) => void) | undefined;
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

const controls =
  "input, textarea, select, button, a[href], label, [contenteditable]:not([contenteditable='false'])";

function asElement(node: EventTarget | null): Element | null {
  return node !== null && is(instance(Element), node) ? node : null;
}

function controlIn(event: Event): boolean {
  return event.composedPath().some((node) => asElement(node)?.matches(controls) ?? false);
}

function itemIdIn(event: Event): string | null {
  for (const node of event.composedPath()) {
    const element = asElement(node);

    if (element?.hasAttribute("data-item")) {
      return element.getAttribute("data-item");
    }
  }

  return null;
}

function translate(node: SVGGElement, { x, y }: Point) {
  node.setAttribute("transform", `translate(${x} ${y})`);
}

const hitWidth = 24;

function createMark(id: string, ink: Ink) {
  const group = element("g", { "data-mark": id, role: "button" });
  const path = element("path", { "data-ink": "" });

  const hit = element("path", {
    stroke: "transparent",
    "stroke-width": String(hitWidth),
    "vector-effect": "non-scaling-stroke",
    visibility: "hidden",
    "pointer-events": "stroke",
  });

  group.append(path, hit);

  return { id, group, path, hit, ink, value: "", writer: "", number: 0 };
}

type Visible = ReturnType<typeof createMark> & { bounds?: DOMRect | undefined };

type Displacement = { by: Point; corner: Corner | null };

const still: Displacement = { by: { x: 0, y: 0 }, corner: null };

const shift = (ink: Ink, by: Point): Ink => ({ ...ink, x: ink.x + by.x, y: ink.y + by.y });

function changed(ink: Ink, { by, corner }: Displacement): Ink {
  return corner ? { ...ink, d: resize(ink.d, corner, by) } : shift(ink, by);
}

const corners: ReadonlyArray<Corner> = [
  { x: "left", y: "top" },
  { x: "right", y: "top" },
  { x: "right", y: "bottom" },
  { x: "left", y: "bottom" },
];

const roomForHandles = 40;

const slip = 3;
const caughtUp = 9;

function withoutSlip({ x, y }: Point, scale: number): Point {
  const pixels = Math.hypot(x, y) * scale;

  const part =
    pixels < caughtUp ? (Math.max(0, 1 - slip / pixels) * caughtUp) / (caughtUp - slip) : 1;

  return { x: x * part, y: y * part };
}

function hasOpenPopover(node: Node): boolean {
  const root = node.getRootNode();

  if (!CSS.supports("selector(:popover-open)") || !tracksFocus(root)) {
    return false;
  }

  return (
    root.querySelector(":popover-open") !== null || ("host" in root && hasOpenPopover(root.host))
  );
}

function isInside({ path }: Visible, at: Point, one: Point, other: Point) {
  const { x, y, width, height } = path.getBBox();
  const left = x + at.x;
  const top = y + at.y;

  return (
    left >= Math.min(one.x, other.x) &&
    left + width <= Math.max(one.x, other.x) &&
    top >= Math.min(one.y, other.y) &&
    top + height <= Math.max(one.y, other.y)
  );
}

function isBoxInside({ x, y, width, height }: Box, one: Point, other: Point) {
  return (
    x >= Math.min(one.x, other.x) &&
    x + width <= Math.max(one.x, other.x) &&
    y >= Math.min(one.y, other.y) &&
    y + height <= Math.max(one.y, other.y)
  );
}

const arrows: ReadonlyMap<string, Point> = new Map([
  ["ArrowLeft", { x: -1, y: 0 }],
  ["ArrowRight", { x: 1, y: 0 }],
  ["ArrowUp", { x: 0, y: -1 }],
  ["ArrowDown", { x: 0, y: 1 }],
]);

const modifiers: ReadonlySet<string> = new Set(["Shift", "Control", "Meta", "Alt"]);

const isDuplicate = ({ key, ctrlKey, metaKey, shiftKey, altKey }: KeyboardEvent) =>
  key.toLowerCase() === "d" && ctrlKey !== metaKey && !shiftKey && !altKey;

type Gesture =
  | { kind: "draw"; ink: Ink; path: (end: Point) => string }
  | {
      kind: "drag";
      marks: Set<Visible>;
      items: Map<string, Point>;
      start: Point;
      by: Point;
      corner: Corner | null;
      pressed: string | null;
      ids: ReadonlyArray<string> | null;
      heldIds: ReadonlyArray<string>;
    }
  | {
      kind: "nudge";
      marks: ReadonlySet<Visible>;
      items: Map<string, Point>;
      by: Point;
      corner: Corner | null;
      held: Set<string>;
      heldIds: ReadonlyArray<string>;
    }
  | { kind: "marquee"; start: Point; end: Point }
  | { kind: "erase"; mark: Visible }
  | { kind: "pan"; start: Point };

/**
 * Use `drags` to replace the temporary movements of other people, measured from the latest ink of
 * each mark. They affect what the person sees and can pick. A local move takes precedence, and
 * `save` and `saveAll` receive only local changes.
 *
 * Give `root` when HTML items live outside `svg`: the element that contains both `svg` and their
 * elements. Call `items` with each item's box in canvas coordinates and its callbacks. Each item
 * element carries `data-item` with the item id; the surface focuses it, sets `data-selected` and
 * previews a move with the CSS `translate` property.
 */
export function surface(
  svg: SVGSVGElement,
  callbacks: Callbacks,
  initial?: DOMMatrix | SVGSVGElement | null,
  theme: Partial<Record<Color, string>> = {},
  root?: HTMLElement,
) {
  const colors = { ...palette, ...theme };

  const host: Pick<
    HTMLElement,
    "addEventListener" | "contains" | "querySelectorAll" | "setPointerCapture"
  > = root ?? svg;

  function paint(path: SVGPathElement, ink: Ink) {
    path.setAttribute("d", ink.d);
    path.setAttribute("stroke", colors[ink.color]);
    path.setAttribute("stroke-width", String(ink.width));
  }

  const controller = new AbortController();
  const { signal } = controller;
  const preview = element("path", { "pointer-events": "none" });
  const liveInk = element("g", { "pointer-events": "none" });
  const fullLayer = element("rect", { style: "fill: transparent; stroke: none" });
  liveInk.style.willChange = "transform";
  liveInk.append(fullLayer);
  let shown: Shown = { x: 0, y: 0, width: 0, height: 0, scale: 1 };
  let aligned = "";

  function alignToPixels() {
    const { x, y, width, height, scale } = shown;
    const pixels = scale * window.devicePixelRatio;
    const next = [x, y, width, height, pixels].join(" ");

    if (next === aligned) {
      return;
    }

    aligned = next;
    liveInk.setAttribute("transform", `translate(${x} ${y}) scale(${1 / pixels})`);
    preview.setAttribute("transform", `scale(${pixels}) translate(${-x} ${-y})`);
    fullLayer.setAttribute("width", String(Math.ceil(width * pixels)));
    fullLayer.setAttribute("height", String(Math.ceil(height * pixels)));
  }

  const selected = new Map<string, SVGRectElement>();
  const selectedItems = new Set<string>();
  const itemMap = new Map<string, Item>();
  let hasParents = false;
  let itemNodes = new Map<string, HTMLElement>();
  let focusedItemId: string | null = null;

  function chosenIds(): ReadonlyArray<string> {
    return [...selected.keys(), ...selectedItems];
  }

  function chosenCount(): number {
    return selected.size + selectedItems.size;
  }

  function isChosen(id: string): boolean {
    return selected.has(id) || selectedItems.has(id);
  }

  function selectedItemIds(): ReadonlyArray<string> {
    return [...selectedItems].filter((id) => itemMap.has(id));
  }

  function refreshNodes() {
    const next = new Map<string, HTMLElement>();

    for (const node of host.querySelectorAll<HTMLElement>("[data-item]")) {
      const id = node.getAttribute("data-item");

      if (id !== null) {
        next.set(id, node);
      }
    }

    itemNodes = next;
  }

  function nodeOf(id: string): HTMLElement | undefined {
    return itemNodes.get(id);
  }

  function itemPoint(id: string): Point | undefined {
    const item = itemMap.get(id);

    return item && { x: item.box.x, y: item.box.y };
  }

  function selectedItemPoints(): Map<string, Point> {
    const items = new Map<string, Point>();

    for (const id of selectedItemIds()) {
      const at = itemPoint(id);

      if (at) {
        items.set(id, at);
      }
    }

    return items;
  }

  function movingItemPoints(): Map<string, Point> {
    const items = selectedItemPoints();

    if (!hasParents) {
      return items;
    }

    const children = new Map<string, Array<string>>();

    for (const item of itemMap.values()) {
      if (item.parent === undefined || item.parent === null || item.parent === "") {
        continue;
      }

      const list = children.get(item.parent);

      if (list === undefined) {
        children.set(item.parent, [item.id]);
      } else {
        list.push(item.id);
      }
    }

    for (const id of items.keys()) {
      for (const child of children.get(id) ?? []) {
        if (!items.has(child)) {
          const at = itemPoint(child);

          if (at !== undefined) {
            items.set(child, at);
          }
        }
      }
    }

    return items;
  }

  function applyNode(id: string, chosen: boolean) {
    const node = nodeOf(id);

    if (!node) {
      return;
    }

    node.tabIndex = tool === "select" ? 0 : -1;

    if (chosen) {
      node.setAttribute("data-selected", "true");
    } else {
      node.removeAttribute("data-selected");
    }
  }

  function previewItems(starts: ReadonlyMap<string, Point>, by: Point) {
    for (const id of starts.keys()) {
      nodeOf(id)?.style.setProperty("translate", `${by.x}px ${by.y}px`);
    }
  }

  function clearItemPreview(starts: ReadonlyMap<string, Point>) {
    for (const id of starts.keys()) {
      nodeOf(id)?.style.removeProperty("translate");
    }
  }

  function moveItems(starts: ReadonlyMap<string, Point>, by: Point) {
    for (const [id, start] of starts) {
      itemMap.get(id)?.move?.({ x: start.x + by.x, y: start.y + by.y });
    }
  }

  function inkChangesFor(
    marks: Iterable<Visible>,
    change: Displacement,
  ): Array<Extract<Change, { kind: "ink" }>> {
    const present = [...marks].filter((mark) => visible.get(mark.id) === mark);

    if (change.corner && present.every((mark) => changed(mark.ink, change).d === mark.ink.d)) {
      return [];
    }

    return present.map((mark) => ({
      kind: "ink",
      id: mark.id,
      ink: JSON.stringify(changed(mark.ink, change)),
    }));
  }

  function hasMovedAncestor(id: string, moving: ReadonlyMap<string, Point>): boolean {
    const seen = new Set<string>();

    for (
      let parent = itemMap.get(id)?.parent;
      parent !== undefined && parent !== null && parent !== "" && !seen.has(parent);
      parent = itemMap.get(parent)?.parent
    ) {
      seen.add(parent);

      if (moving.has(parent)) {
        return true;
      }
    }

    return false;
  }

  function itemMoveChanges(starts: ReadonlyMap<string, Point>, by: Point): Array<Change> {
    const changes: Array<Change> = [];

    for (const [id, start] of starts) {
      if (!itemMap.has(id) || (hasParents && hasMovedAncestor(id, starts))) {
        continue;
      }

      changes.push({ kind: "move", id, to: { x: start.x + by.x, y: start.y + by.y } });
    }

    return changes;
  }

  function followView(next: Shown) {
    const scale = shown?.scale;
    shown = next;
    alignToPixels();

    if (chosenCount() === 1 && scale !== next.scale) {
      showGrips();
    }
  }

  const view = viewport(svg, callbacks.zoom, followView, initial);
  const visible = new Map<string, Visible>();
  const groups = new WeakMap<EventTarget, Visible>();
  let peers: ReadonlyMap<string, Point> = new Map();

  function target(event: Event) {
    const group = event.composedPath().find((node) => groups.has(node));

    if (group) {
      return groups.get(group)?.id ?? null;
    }

    const id = itemIdIn(event);

    return id !== null && itemMap.has(id) ? id : null;
  }

  const pointers = new Map<number, Point>();
  let tool: Tool = "select";
  let color: Color = "white";
  let reported: string | null = null;
  let gesture: Gesture | undefined;
  let place: Point | null = null;
  let screen: Point | null = null;
  let pinched = false;
  let isRendering = false;
  let copies: ReadonlyArray<string> = [];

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

  const grips = element("g", { "aria-hidden": "true" });
  const cornerOf = new Map<Element, Corner>();

  const dots = corners.map((corner) => {
    const dot = element("path", {
      "pointer-events": "none",
      stroke: colors.white,
      "stroke-width": "8",
      "stroke-linecap": "square",
      "vector-effect": "non-scaling-stroke",
    });

    const grip = element("path", {
      "data-corner": `${corner.x} ${corner.y}`,
      stroke: "transparent",
      "stroke-width": "20",
      "stroke-linecap": "square",
      "vector-effect": "non-scaling-stroke",
      "pointer-events": "stroke",
    });

    grip.style.cursor =
      (corner.x === "left") === (corner.y === "top") ? "nwse-resize" : "nesw-resize";
    cornerOf.set(grip, corner);
    grips.append(dot, grip);

    return { corner, parts: [dot, grip] };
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

  function outline(mark: Visible, measured?: DOMRect) {
    const frame = selected.get(mark.id);

    if (!frame) {
      return;
    }

    const bounds = measured ?? mark.path.getBBox();
    const pad = mark.ink.width / 2 + 6;
    frame.setAttribute("x", String(bounds.x - pad));
    frame.setAttribute("y", String(bounds.y - pad));
    frame.setAttribute("width", String(bounds.width + 2 * pad));
    frame.setAttribute("height", String(bounds.height + 2 * pad));
    mark.group.append(frame);
    showGrips();
  }

  function resizable() {
    const ids = chosenIds();
    const mark = ids.length === 1 ? visible.get(ids[0] ?? "") : undefined;

    return mark && canResize(mark.ink.d) ? mark : undefined;
  }

  function showGrips() {
    const mark = resizable();
    const frame = mark && selected.get(mark.id);

    if (!frame) {
      grips.remove();

      return;
    }

    const [x = 0, y = 0, width = 0, height = 0] = ["x", "y", "width", "height"].map((name) =>
      Number(frame.getAttribute(name)),
    );

    if (Math.min(width, height) * view.scale() < roomForHandles) {
      grips.remove();

      return;
    }

    for (const { corner, parts } of dots) {
      const at = `M${corner.x === "left" ? x : x + width} ${corner.y === "top" ? y : y + height}h0`;

      for (const part of parts) {
        if (part.getAttribute("d") !== at) {
          part.setAttribute("d", at);
        }
      }
    }

    if (mark.group.lastChild !== grips) {
      mark.group.append(grips);
    }
  }

  function select(ids: ReadonlyArray<string>) {
    const next = new Set(ids);

    for (const [id, frame] of [...selected]) {
      if (!next.has(id) || !visible.has(id)) {
        frame.remove();
        selected.delete(id);
        visible.get(id)?.group.setAttribute("aria-pressed", "false");
      }
    }

    for (const id of [...selectedItems]) {
      if (!next.has(id) || !itemMap.has(id)) {
        selectedItems.delete(id);
        applyNode(id, false);
      }
    }

    for (const id of next) {
      if (!visible.has(id) && itemMap.has(id) && !selectedItems.has(id)) {
        selectedItems.add(id);
        applyNode(id, true);
      }
    }

    const added = [...next].flatMap((id) => {
      const mark = selected.has(id) ? undefined : visible.get(id);

      return mark ? [{ mark, bounds: mark.path.getBBox() }] : [];
    });

    for (const { mark, bounds } of added) {
      selected.set(mark.id, dashed());
      mark.group.setAttribute("aria-pressed", "true");
      outline(mark, bounds);
    }

    const chosen = chosenIds();
    const only = chosen.length === 1 ? (chosen[0] ?? null) : null;

    if (only !== reported) {
      showGrips();
      reported = only;
      callbacks.select(only);
    }
  }

  function toggle(id: string) {
    const others = chosenIds().filter((other) => other !== id);
    select(isChosen(id) ? others : [...others, id]);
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

  function inkNow(mark: Visible) {
    return gesture && "by" in gesture && gesture.marks.has(mark)
      ? changed(mark.ink, gesture)
      : mark.ink;
  }

  function isMovedHere(mark: Visible) {
    return (
      (gesture?.kind === "nudge" || (gesture?.kind === "drag" && gesture.ids !== null)) &&
      gesture.marks.has(mark)
    );
  }

  function placeNow(mark: Visible): Ink {
    const by = isMovedHere(mark) ? undefined : peers.get(mark.id);

    return by ? shift(mark.ink, by) : inkNow(mark);
  }

  function settle(mark: Visible) {
    const ink = placeNow(mark);
    translate(mark.group, ink);

    if (mark.path.getAttribute("d") !== ink.d) {
      mark.bounds = undefined;
      mark.path.setAttribute("d", ink.d);
      mark.hit.setAttribute("d", ink.d);
      outline(mark);
    }
  }

  function drags(next: ReadonlyMap<string, Point>) {
    const before = peers;
    peers = new Map([...next].map(([id, { x, y }]) => [id, { x, y }]));

    for (const id of new Set([...before.keys(), ...peers.keys()])) {
      const mark = visible.get(id);
      const { x, y } = before.get(id) ?? { x: 0, y: 0 };
      const by = peers.get(id) ?? { x: 0, y: 0 };

      if (mark && (by.x !== x || by.y !== y) && !isMovedHere(mark)) {
        settle(mark);
      }
    }
  }

  function selectCopies() {
    const [first] = copies;
    const mark = first === undefined ? undefined : visible.get(first);

    if (!mark || signal.aborted) {
      return;
    }

    select(copies);
    copies = [];

    if (svg.contains(activeElement())) {
      mark.group.focus({ preventScroll: true });
    }
  }

  function duplicate(event: KeyboardEvent, addAll: NonNullable<Callbacks["addAll"]>) {
    event.preventDefault();

    if (event.repeat) {
      return;
    }

    const by = { x: 16, y: 16 };

    const inks = [...selection()]
      .sort((a, b) => a.number - b.number)
      .map((mark) => JSON.stringify(shift(inkNow(mark), by)));

    commit();

    if (!signal.aborted) {
      copies = addAll(inks);
      selectCopies();
    }
  }

  function saveChange(marks: ReadonlySet<Visible>, change: Displacement) {
    const isSame = ({ ink }: Visible) => changed(ink, change).d === ink.d;

    if (!change.corner || ![...marks].every(isSame)) {
      saveMarks(marks, (ink) => JSON.stringify(changed(ink, change)));
    }
  }

  function commitMoveChanges(
    marks: ReadonlySet<Visible>,
    items: ReadonlyMap<string, Point>,
    change: Displacement,
  ) {
    if (callbacks.change) {
      const changes = [...inkChangesFor(marks, change), ...itemMoveChanges(items, change.by)];

      if (changes.length > 0) {
        callbacks.change(changes);
      }

      return;
    }

    saveChange(marks, change);
    moveItems(items, change.by);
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

    if (!signal.aborted && (gesture.by.x || gesture.by.y)) {
      drop(gesture);
    } else {
      cancel();
    }
  }

  function activeElement() {
    const tree = svg.getRootNode();

    return tracksFocus(tree) ? tree.activeElement : null;
  }

  function ownsFocus() {
    const active = activeElement();
    const element = active === null ? null : asElement(active);

    return element !== null && (svg.contains(element) || element.closest("[data-item]") !== null);
  }

  function render(marks: ReadonlyArray<Mark>) {
    const isNested = isRendering;
    isRendering = true;

    try {
      show(marks);
    } finally {
      isRendering = isNested;
    }

    if (!isNested && gesture?.kind === "nudge" && !ownsFocus()) {
      commit();
    }
  }

  function removeMark(mark: Visible) {
    mark.group.remove();
    visible.delete(mark.id);

    if (gesture?.kind === "drag") {
      gesture.marks.delete(mark);

      if (gesture.pressed === mark.id) {
        gesture.pressed = null;
      }
    }
  }

  function show(marks: ReadonlyArray<Mark>) {
    const active = activeElement();
    const focus = active && groups.get(active)?.group;
    let previous: Element | null = null;
    let hasMovedSelection = false;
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
          removeMark(mark);
        }
      }
    }

    for (let item = marks[at]; item !== undefined; item = marks[++at]) {
      const { id, writer, ink: value } = item;
      const existing = visible.get(id);
      const ink = existing?.value === value ? existing.ink : decode(value);

      if (!ink) {
        if (existing) {
          removeMark(existing);
        }

        continue;
      }

      const mark: Visible = existing ?? createMark(id, ink);
      number++;

      if (!existing) {
        visible.set(id, mark);
        groups.set(mark.group, mark);
        mark.group.setAttribute("aria-pressed", "false");
        markTool(mark);
      }

      if (mark.number !== number || mark.ink.color !== ink.color || mark.writer !== writer) {
        mark.number = number;
        const by = writer === "" ? "" : `, by ${writer}`;

        mark.group.setAttribute("aria-label", `Stroke ${number}, ${ink.color}${by}`);
      }

      if (mark.writer !== writer || !existing) {
        mark.writer = writer;
        mark.group.setAttribute("data-writer", writer);
      }

      if (mark.value !== value) {
        const { d, color, width } = mark.ink;
        const isOnlyMoved = existing && d === ink.d && color === ink.color && width === ink.width;
        mark.ink = ink;
        mark.value = value;

        if (!isOnlyMoved) {
          mark.bounds = undefined;
          paint(mark.path, ink);
          mark.hit.setAttribute("d", ink.d);
        }

        settle(mark);

        if (!isOnlyMoved) {
          outline(mark);
        } else if (selected.has(id)) {
          hasMovedSelection = true;
        }
      }

      const next: Element | null = previous ? previous.nextElementSibling : layer.firstElementChild;

      if (next !== mark.group) {
        layer.insertBefore(mark.group, next);
      }

      previous = mark.group;
    }

    if (hasMovedSelection) {
      showGrips();
    }

    select(chosenIds());

    if (focus && svg.ownerDocument.activeElement === svg.ownerDocument.body) {
      (layer.contains(focus) ? focus : svg).focus({ preventScroll: true });
    }

    selectCopies();
  }

  function drawInk({ d }: Ink) {
    alignToPixels();
    preview.setAttribute("d", d);
  }

  function clear() {
    const ended = gesture;
    gesture = undefined;

    if (ended?.kind === "pan") {
      svg.style.cursor = "grab";
    }

    if (ended && "by" in ended) {
      ended.marks.forEach(settle);
    }

    if (ended && "items" in ended) {
      clearItemPreview(ended.items);
    }

    marquee.remove();
    preview.remove();

    if (ended?.kind === "draw") {
      callbacks.strokePreview?.(false);
    }
  }

  function endDrag(ended: Gesture | undefined) {
    if (ended?.kind === "drag" && !ended.corner && ended.ids) {
      callbacks.drag?.(ended.ids, null);
    }
  }

  function release(ended: Gesture | undefined) {
    if ((ended?.kind === "drag" || ended?.kind === "nudge") && ended.heldIds.length > 0) {
      callbacks.letGo?.(ended.heldIds);
    }
  }

  function cancel() {
    const ended = gesture;
    clear();
    endDrag(ended);
    release(ended);
  }

  function begin(next: DrawingTool, start: Point) {
    const path = stroke(next, start);
    const ink = { d: path(start), x: 0, y: 0, color, width: 4 };
    gesture = { kind: "draw", ink, path };
    alignToPixels();
    paint(preview, ink);
    liveInk.append(preview);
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
    const pressed = isAdding ? null : mark.id;
    const heldIds = chosenIds();

    callbacks.grab?.(heldIds);
    gesture = {
      kind: "drag",
      start,
      marks: selection(),
      items: movingItemPoints(),
      ...still,
      pressed,
      ids: null,
      heldIds,
    };
  }

  function pressItem(id: string, start: Point, isAdding: boolean) {
    if (isAdding) {
      toggle(id);
    } else if (!isChosen(id)) {
      select([id]);
    }

    if (!isChosen(id)) {
      svg.focus({ preventScroll: true });

      return;
    }

    nodeOf(id)?.focus({ preventScroll: true });
    const items = movingItemPoints();
    const pressed = isAdding ? null : id;
    const heldIds = chosenIds();

    callbacks.grab?.(heldIds);
    gesture = {
      kind: "drag",
      start,
      marks: selection(),
      items,
      ...still,
      pressed,
      ids: null,
      heldIds,
    };
  }

  function leaveKeyboard() {
    if (cursor) {
      cancel();
      cursor = undefined;
      crosshair.remove();
      tell(null);
    }
  }

  function beside(point: Point, found: Visible | undefined) {
    const reach = hitWidth / (2 * view.scale());

    for (let node = layer.lastElementChild; node; node = node.previousElementSibling) {
      const mark = groups.get(node);

      if (!mark) {
        continue;
      }

      if (mark === found) {
        break;
      }

      const ink = placeNow(mark);
      const x = point.x - ink.x;
      const y = point.y - ink.y;
      const box = (mark.bounds ??= mark.path.getBBox());
      const outside = Math.max(box.x - x, x - box.x - box.width, box.y - y, y - box.y - box.height);

      if (outside > 0 && outside <= reach && mark.hit.isPointInStroke(new DOMPoint(x, y))) {
        return mark;
      }
    }

    return found;
  }

  function hit(event: PointerEvent, start: Point) {
    if ((tool !== "select" && tool !== "eraser") || pointers.size > 0 || event.button !== 0) {
      return { id: null, corner: null };
    }

    const root = svg.getRootNode();
    const scope = tracksFocus(root) ? root : svg.ownerDocument;
    const hits = scope.elementsFromPoint(event.clientX, event.clientY);
    const painted = hits.find((node) => node.hasAttribute("data-ink") && layer.contains(node));
    const grip = grips.isConnected && hits.find((node) => cornerOf.has(node));
    const corner = (grip && cornerOf.get(grip)) || null;
    const path = painted ?? hits.find((node) => node.localName === "path" && layer.contains(node));
    const id = path?.parentElement?.getAttribute("data-mark") ?? null;

    if (painted || corner) {
      return { id, corner };
    }

    const mark = beside(start, id === null ? undefined : visible.get(id));

    return { id: mark?.id ?? null, corner };
  }

  function down(event: PointerEvent) {
    if (controlIn(event)) {
      return;
    }

    const itemId = itemIdIn(event);
    const targetElement = asElement(event.target);
    const inSvg = event.target === svg || (targetElement !== null && svg.contains(targetElement));

    if (itemId === null && !inSvg) {
      return;
    }

    const start = view.point(event);
    const { id, corner } = itemId === null ? hit(event, start) : { id: null, corner: null };
    copies = [];
    commit();

    if (event.button !== 0 || signal.aborted) {
      return;
    }

    if (itemId !== null) {
      if (!itemMap.has(itemId) || tool !== "select") {
        return;
      }
    }

    event.preventDefault();
    leaveKeyboard();
    (itemId === null ? svg : (nodeOf(itemId) ?? host)).setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, event);

    if (pointers.size > 1) {
      cancel();

      return;
    }

    if (itemId !== null) {
      pressItem(itemId, start, event.shiftKey);

      return;
    }

    const mark = id === null ? undefined : visible.get(id);

    if (tool === "select") {
      const single = corner && resizable();

      if (single) {
        single.group.focus({ preventScroll: true });
        const marks = new Set([single]);
        const heldIds = [single.id];

        callbacks.grab?.(heldIds);
        gesture = {
          kind: "drag",
          start,
          marks,
          items: new Map(),
          ...still,
          corner,
          pressed: null,
          ids: null,
          heldIds,
        };
      } else {
        press(mark, start, event.shiftKey);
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
        const { marks, start, by } = gesture;
        const next = withoutSlip({ x: end.x - start.x, y: end.y - start.y }, view.scale());

        if ((!marks.size && !gesture.items.size) || (next.x === by.x && next.y === by.y)) {
          break;
        }

        gesture.by = next;

        if (gesture.ids?.length !== marks.size + gesture.items.size) {
          gesture.ids = [...marks].map(({ id }) => id).concat([...gesture.items.keys()]);
        }

        marks.forEach(settle);
        previewItems(gesture.items, next);

        if (!gesture.corner && gesture.ids && gesture.ids.length > 0) {
          callbacks.drag?.(gesture.ids, { ...next });
        }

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
        drawInk(gesture.ink);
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

    if (!action || event.type !== "pointerup" || action.kind === "pan") {
      cancel();

      return;
    }

    drop(action);
  }

  function drop(action: Exclude<Gesture, { kind: "pan" }>) {
    clear();

    try {
      complete(action);
    } finally {
      endDrag(action);
      release(action);
    }
  }

  function complete(action: Exclude<Gesture, { kind: "pan" }>) {
    if (action.kind === "draw") {
      const ink = JSON.stringify(action.ink);

      if (callbacks.change) {
        callbacks.change([{ kind: "ink", id: null, ink }]);
      } else {
        callbacks.save(null, ink);
      }

      return;
    }

    if (action.kind === "marquee") {
      const { start, end } = action;

      const inside = [...visible.values()].filter((mark) =>
        isInside(mark, placeNow(mark), start, end),
      );

      const insideItems = [...itemMap.values()].filter(({ box }) => isBoxInside(box, start, end));

      select([...chosenIds(), ...inside.map(({ id }) => id), ...insideItems.map(({ id }) => id)]);
    } else if (action.kind === "erase") {
      if (callbacks.change) {
        callbacks.change([{ kind: "ink", id: action.mark.id, ink: "" }]);
      } else {
        saveMarks([action.mark], () => "");
      }
    } else if (action.by.x || action.by.y) {
      commitMoveChanges(action.marks, action.items, action);
    } else if (action.kind === "drag" && action.pressed !== null) {
      select([action.pressed]);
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
      drawInk(gesture.ink);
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

    const target = asElement(event.target);

    if (event.target !== svg && !(target !== null && svg.contains(target)) && pointers.size === 0) {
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
    const single = event.altKey ? resizable() : undefined;

    if (gesture?.kind === "nudge" && !gesture.corner === !!single) {
      commit();
    }

    const marks = selection();
    const itemIds = selectedItemIds();

    if (signal.aborted || (!marks.size && !itemIds.length)) {
      return;
    }

    if (gesture?.kind !== "nudge") {
      const corner: Corner | null = single ? { x: "right", y: "bottom" } : null;
      const items = movingItemPoints();
      const heldIds = chosenIds();

      callbacks.grab?.(heldIds);
      gesture = { kind: "nudge", marks, items, ...still, corner, held: new Set(), heldIds };
    }

    const step = event.shiftKey ? 10 : 1;
    const { by, held } = gesture;
    held.add(event.code);
    gesture.by = { x: by.x + x * step, y: by.y + y * step };
    gesture.marks.forEach(settle);
    previewItems(gesture.items, gesture.by);
  }

  function keyUp(event: KeyboardEvent) {
    if (controlIn(event) || !onSurface(event)) {
      return;
    }

    if (gesture?.kind !== "nudge") {
      return;
    }

    gesture.held.delete(event.code);

    if (!gesture.held.size || event.key === "Meta") {
      commit();
    }
  }

  function onSurface(event: Event) {
    const node = asElement(event.target);

    return (
      event.target === svg || (node !== null && svg.contains(node)) || itemIdIn(event) !== null
    );
  }

  function key(event: KeyboardEvent) {
    if (controlIn(event) || !onSurface(event)) {
      return;
    }

    const arrow = arrows.get(event.key);
    const activate = event.key === "Enter" || event.key === " ";

    if (activate && event.repeat && target(event) !== null) {
      event.preventDefault();

      return;
    }

    const isOnDrawing = event.target === svg || target(event) !== null;
    const isFree = !gesture || gesture.kind === "nudge";

    if (callbacks.addAll && isDuplicate(event) && selected.size && isOnDrawing && isFree) {
      duplicate(event, callbacks.addAll);

      return;
    }

    if (!modifiers.has(event.key)) {
      copies = [];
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

    if (id === null ? !chosenCount() : !isChosen(id)) {
      if (arrow && gesture?.kind === "nudge" && gesture.held.has(event.code)) {
        event.preventDefault();
      }

      return;
    }

    if (arrow) {
      nudge(event, arrow);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      const marks = selection();
      const items = selectedItemIds();

      if (callbacks.change) {
        const changes: Array<Change> = [
          ...[...marks].map((mark): Change => ({ kind: "ink", id: mark.id, ink: "" })),
          ...items.map((id): Change => ({ kind: "remove", id })),
        ];

        if (changes.length > 0) {
          callbacks.change(changes);
        }
      } else {
        saveMarks(marks, () => "");

        for (const each of items) {
          itemMap.get(each)?.remove?.();
        }
      }
    }
  }

  function keepNextTap(event: TouchEvent) {
    if (event.cancelable && !hasOpenPopover(svg)) {
      event.preventDefault();
    }
  }

  function leaveFocus({ relatedTarget }: FocusEvent) {
    const staysHere =
      relatedTarget !== null &&
      (relatedTarget === svg || relatedTarget === exit || groups.has(relatedTarget));

    if (!isRendering && !staysHere) {
      copies = [];
      commit();
    }
  }

  svg.addEventListener("touchstart", keepNextTap, { signal, passive: false });
  host.addEventListener("pointerdown", down, { signal });
  host.addEventListener("pointermove", move, { signal });
  host.addEventListener("pointerup", finish, { signal });
  host.addEventListener("pointercancel", finish, { signal });
  host.addEventListener("lostpointercapture", finish, { signal });
  host.addEventListener("keydown", key, { signal });
  host.addEventListener("keyup", keyUp, { signal });
  host.addEventListener("focusout", leaveFocus, { signal });
  host.addEventListener(
    "focusin",
    (event) => {
      const target = asElement(event.target);

      focusedItemId = target?.closest("[data-item]")?.getAttribute("data-item") ?? null;
    },
    { signal },
  );
  host.addEventListener("pointerdown", follow, { signal });
  host.addEventListener("pointermove", follow, { signal });
  host.addEventListener("pointerup", follow, { signal });
  svg.addEventListener("pointercancel", leave, { signal });
  svg.addEventListener("pointerleave", leave, { signal });
  window.addEventListener("blur", leave, { signal });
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
    items(next: ReadonlyArray<Item>) {
      const focused = activeElement();

      const focusedItem =
        focused === null ? null : (asElement(focused)?.closest("[data-item]") ?? null);

      if (focusedItem !== null) {
        focusedItemId = focusedItem.getAttribute("data-item");
      } else if (focused !== null && focused !== svg.ownerDocument.body) {
        focusedItemId = null;
      }

      const present = new Set(next.map(({ id }) => id));

      itemMap.clear();
      hasParents = false;

      for (const item of next) {
        itemMap.set(item.id, item);

        if (item.parent !== undefined && item.parent !== null && item.parent !== "") {
          hasParents = true;
        }
      }

      refreshNodes();

      for (const id of itemMap.keys()) {
        applyNode(id, selectedItems.has(id));

        if (gesture && "items" in gesture && gesture.items.has(id)) {
          nodeOf(id)?.style.setProperty("translate", `${gesture.by.x}px ${gesture.by.y}px`);
        }
      }

      for (const id of [...selectedItems]) {
        if (!present.has(id)) {
          selectedItems.delete(id);
          applyNode(id, false);
        }
      }

      select(chosenIds());

      if (
        focusedItemId !== null &&
        !present.has(focusedItemId) &&
        activeElement() === svg.ownerDocument.body
      ) {
        focusedItemId = null;
        svg.focus({ preventScroll: true });
      }
    },
    commitMove,
    drags,
    tool(next: Tool) {
      copies = [];
      commit();
      leaveKeyboard();
      cancel();
      tool = next;

      for (const mark of visible.values()) {
        markTool(mark);
      }

      for (const id of itemMap.keys()) {
        applyNode(id, selectedItems.has(id));
      }

      if (tool !== "select") {
        select([]);
      }

      if (tool === "select" || tool === "eraser" || tool === "hand") {
        liveInk.remove();
      } else if (!liveInk.isConnected) {
        layer.append(liveInk);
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
      liveInk.remove();
      pointers.clear();
      tell(null);
    },
  };
}
