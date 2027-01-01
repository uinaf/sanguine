import type {
  Callbacks,
  Change,
  Color,
  Item,
  Mark,
  Point,
  Presence,
  Tool,
} from "@sanguine.build/client/editor";
import {
  createElement,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useEffectEvent,
  useLayoutEffect,
  useState,
} from "react";

import { newBoard } from "./board.ts";
import { everyTool, type History, ToolBar, ViewBar } from "./controls.ts";
import { AroundEditor } from "./place.ts";
import { styles } from "./styles.ts";

export type Look = {
  /** The tools in the bar, in this order. Without it, all of them. */
  readonly tools?: ReadonlyArray<Tool>;
  /** Without it, the first of `tools`. */
  readonly defaultTool?: Tool;
  /** Your own controls. They stand after the zoom. */
  readonly controls?: ReactNode;
  /** Your own content on the canvas. Give each part a `<Place>`. */
  readonly children?: ReactNode;
  /** What a screen reader calls the drawing. */
  readonly label?: string;
  readonly className?: string;
  readonly style?: CSSProperties;
  /** Hears what moves while the pointer drags selected marks, items, and items inside them. */
  readonly drag?: Callbacks["drag"];
};

export type FrameProps = Look & {
  /** With another number, a stroke that is under way is given up and the view starts again. */
  readonly session?: number;
  readonly marks: ReadonlyArray<Mark>;
  /** HTML items of the app, in the coordinates of the drawing. Their elements carry `data-item`. */
  readonly items?: ReadonlyArray<Item> | undefined;
  readonly save: Callbacks["save"];
  readonly saveAll: NonNullable<Callbacks["saveAll"]>;
  readonly addAll: NonNullable<Callbacks["addAll"]>;
  readonly history?: History;
  /** Hears where this person is, to show it to others. */
  readonly presence?: (now: Presence | null) => void;
  readonly change?: Callbacks["change"];
  readonly grab?: Callbacks["grab"];
  readonly letGo?: Callbacks["letGo"];
  readonly drags?: ReadonlyMap<string, Point>;
  readonly peers?: ReactNode;
  readonly isOpen?: boolean;
  readonly status?: string | null;
  readonly notes?: ReactNode;
};

const typing = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
const still: ReadonlyMap<string, Point> = new Map();
const noItems: ReadonlyArray<Item> = [];

export function Frame(props: FrameProps): ReactNode {
  const {
    marks,
    history,
    isOpen = true,
    status = null,
    tools = everyTool,
    session = 0,
    items = noItems,
  } = props;

  const [svg, setSvg] = useState<SVGSVGElement | null>(null);
  const [layer, setLayer] = useState<HTMLDivElement | null>(null);
  const [board] = useState(newBoard);
  const [chosen, setTool] = useState<Tool>(props.defaultTool ?? tools[0] ?? "select");
  const tool = isOpen ? chosen : "select";
  const [color, setColor] = useState<Color>("white");
  const [percent, setPercent] = useState(100);
  const save = useEffectEvent(props.save);
  const saveAll = useEffectEvent(props.saveAll);
  const addAll = useEffectEvent(props.addAll);
  const tellPresence = useEffectEvent((now: Presence | null) => props.presence?.(now));

  const drag = useEffectEvent((ids: ReadonlyArray<string>, by: Point | null) =>
    props.drag?.(ids, by),
  );

  const change = useEffectEvent((changes: ReadonlyArray<Change>) => props.change?.(changes));

  const grab = useEffectEvent((ids: ReadonlyArray<string>) => props.grab?.(ids));
  const letGo = useEffectEvent((ids: ReadonlyArray<string>) => props.letGo?.(ids));
  const hasChange = props.change !== undefined;
  const hasGrab = props.grab !== undefined;
  const hasLetGo = props.letGo !== undefined;

  useLayoutEffect(() => {
    if (svg === null || layer === null) {
      return;
    }

    return board.begin({
      ...{ svg, layer, zoom: setPercent },
      save: (id, ink) => {
        save(id, ink);
      },
      saveAll: (changes) => {
        saveAll(changes);
      },
      addAll: (inks) => addAll(inks),
      drag: (ids, by) => drag(ids, by),
      ...(hasChange ? { change: (changes) => change(changes) } : null),
      ...(hasGrab ? { grab: (ids) => grab(ids) } : null),
      ...(hasLetGo ? { letGo: (ids) => letGo(ids) } : null),
      presence: (now) => {
        tellPresence(now);
      },
    });
  }, [board, svg, layer, session, hasChange, hasGrab, hasLetGo]);

  useLayoutEffect(() => {
    board.tool(tool);
  }, [board, tool, isOpen]);

  useLayoutEffect(() => {
    board.color(color);
  }, [board, color]);

  useLayoutEffect(() => {
    board.render(marks);
  }, [board, marks]);

  useLayoutEffect(() => {
    board.items(items);
  }, [board, items]);

  useLayoutEffect(() => {
    board.drags(props.drags ?? still);
  }, [board, props.drags]);

  const onKeyDown = (event: KeyboardEvent): void => {
    const isUndoKey = event.key.toLowerCase() === "z" && (event.ctrlKey || event.metaKey);
    const isTyping = document.activeElement?.matches(typing) ?? false;

    if (history !== undefined && isUndoKey && !isTyping) {
      event.preventDefault();
      (event.shiftKey ? history.redo : history.undo)();
    }
  };

  const { className = "", style, label = "Drawing", controls, children } = props;

  return createElement(
    "div",
    { className: `sanguine-editor ${className}`.trimEnd(), style, "data-tool": tool, onKeyDown },
    createElement("style", { href: "sanguine-editor", precedence: "sanguine" }, styles),
    createElement(
      "div",
      { inert: !isOpen },
      createElement("svg", {
        ...{ ref: setSvg, className: "sanguine-paper", role: "group", "aria-label": label },
        "aria-busy": !isOpen,
      }),
    ),
    createElement(
      "div",
      { ref: setLayer, className: "sanguine-layer" },
      createElement(AroundEditor, { value: board }, children),
      props.peers,
    ),
    createElement(ToolBar, {
      ...{ tools, tool, color, isOff: !isOpen, onColor: setColor },
      onTool: (next) => {
        setTool(next);
        board.focus();
      },
    }),
    createElement(
      ViewBar,
      {
        ...{ history, percent },
        onZoom: board.zoom,
        onFit: board.fit,
      },
      controls,
    ),
    createElement(
      "div",
      { className: "sanguine-notes" },
      createElement("p", { className: "sanguine-status", role: "status" }, status),
      props.notes,
    ),
  );
}
