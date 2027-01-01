import { holdObjects } from "@sanguine.build/client";
import { Stroke } from "@sanguine.build/client/drawing";
import type { Change as SurfaceChange, Item, Mark } from "@sanguine.build/client/editor";
import type {
  AnyCanvas,
  AnyNode,
  AnyNodeOf,
  Change as CoreChange,
  MoveTo,
  NodeId,
  NodeOf,
  NodesIn,
} from "@sanguine.build/core/define";
import {
  type ComponentType,
  createElement,
  Fragment,
  type ReactNode,
  useEffect,
  useState,
} from "react";
import { is, string } from "valibot";

import type { Opened } from "../hooks.ts";
import { Around, useRead, useSaveState } from "../hooks.ts";
import { newOrder, type Placed } from "../order.ts";
import { sharedCanvas, type Use } from "../share.ts";
import { type NodeProps, useOpened, viewOf } from "../shown.ts";
import { Frame, type Look } from "./frame.ts";
import type { Room } from "./room.ts";

export type EditorViews<C extends AnyCanvas> = {
  readonly [N in NodesIn<C> as N extends typeof Stroke ? never : N["name"]]: ComponentType<
    NodeProps<N>
  >;
};

type CanvasLook = Omit<Look, "items">;

export type CanvasEditorProps<C extends AnyCanvas> = CanvasLook & {
  readonly canvas: C;
  readonly views: EditorViews<C>;
  readonly room: Room;
  readonly report?: (problem: Error) => void;
};

const toError = (cause: unknown): Error =>
  Error.isError(cause) ? cause : new Error("the canvas failed", { cause });

const isNodeId = (id: string): id is NodeId => id !== "";

const isStrokeEntry = (
  entry: Placed,
): entry is { readonly type: typeof Stroke; readonly node: NodeOf<typeof Stroke> } =>
  entry.type === Stroke;

type NodeKind = {
  readonly move: (node: AnyNodeOf<AnyCanvas>, to: MoveTo) => CoreChange;
  readonly remove: (node: AnyNodeOf<AnyCanvas>) => CoreChange;
};

const isNodeKind = (type: AnyNode): type is AnyNode & NodeKind =>
  "move" in type && "remove" in type;

function bareLook(look: CanvasLook): CanvasLook {
  const { children, controls, ...rest } = look;

  void children;
  void controls;

  return rest;
}

function labelOf(type: AnyNode, node: NodeOf<AnyNode>): string | undefined {
  const field = type["~definition"].label;

  if (field === undefined) {
    return undefined;
  }

  const value = Object.entries(node).find(([name]) => name === field)?.[1];

  return is(string(), value) ? value : undefined;
}

type RoomProps = {
  readonly open: Opened;
  readonly views: ReadonlyMap<string, unknown>;
  readonly look: CanvasLook;
  readonly report: (problem: Error) => void;
};

function CanvasRoom({ open, views, look, report }: RoomProps) {
  const [readOrder] = useState(() => newOrder(open));
  const placed = useRead(open, readOrder);
  const saveState = useSaveState();
  const [held, setHeld] = useState<ReturnType<Opened["hold"]> | undefined>(undefined);

  useEffect(() => () => held?.letGo(), [held]);

  const marks: Array<Mark> = [];
  const items: Array<Item> = [];
  const nodes: Array<ReturnType<typeof createElement>> = [];
  const byId = new Map<string, Placed>();

  for (const entry of placed) {
    const { type, node } = entry;

    byId.set(node.id, entry);

    if (isStrokeEntry(entry)) {
      marks.push({ id: entry.node.id, ink: entry.node.ink, writer: "" });
      continue;
    }

    items.push({
      id: node.id,
      box: { x: node.x, y: node.y, width: node.width, height: node.height },
      parent: node.parent,
    });

    const label = labelOf(type, node);

    nodes.push(
      createElement(
        "div",
        {
          key: node.id,
          "data-item": node.id,
          className: "sanguine-place",
          role: "group",
          ...(label === undefined ? null : { "aria-label": label }),
          style: { left: node.x, top: node.y, width: node.width, height: node.height },
        },
        createElement(viewOf(views, type), { node }),
      ),
    );
  }

  const grab = (ids: ReadonlyArray<string>) => {
    held?.letGo();
    const cards: Array<NodeId> = [];
    const strokes: Array<NodeId> = [];

    for (const id of ids) {
      const entry = byId.get(id);

      if (entry === undefined || !isNodeId(id)) {
        continue;
      }

      (isStrokeEntry(entry) ? strokes : cards).push(id);
    }

    setHeld(open.hold([...cards, ...strokes].slice(0, holdObjects)));
  };

  const letGo = () => {
    held?.letGo();
    setHeld(undefined);
  };

  const change = (changes: ReadonlyArray<SurfaceChange>) => {
    const core: Array<CoreChange> = [];
    const removed = new Set<string>();

    for (const change of changes) {
      if (change.kind !== "remove") {
        continue;
      }

      const entry = byId.get(change.id);

      if (entry !== undefined && !isStrokeEntry(entry) && isNodeKind(entry.type)) {
        removed.add(change.id);
      }
    }

    for (const change of changes) {
      if (change.kind === "remove") {
        continue;
      }

      if (change.kind === "ink") {
        if (change.id === null) {
          core.push(Stroke.create({ ink: change.ink }));
          continue;
        }

        const entry = byId.get(change.id);

        if (entry !== undefined && isStrokeEntry(entry)) {
          core.push(Stroke.update(entry.node, { ink: change.ink }));
        }

        continue;
      }

      const entry = byId.get(change.id);

      if (entry === undefined || isStrokeEntry(entry) || !isNodeKind(entry.type)) {
        continue;
      }

      core.push(entry.type.move(entry.node, { x: change.to.x, y: change.to.y }));
    }

    if (removed.size > 0) {
      const depth = (id: string): number => {
        let depth = 0;
        const seen = new Set<string>();

        for (
          let parent = byId.get(id)?.node.parent ?? null;
          parent !== null && !seen.has(parent);
          parent = byId.get(parent)?.node.parent ?? null
        ) {
          seen.add(parent);
          depth += 1;
        }

        return depth;
      };

      for (const [id, entry] of byId) {
        if (removed.has(id) || isStrokeEntry(entry) || !isNodeKind(entry.type)) {
          continue;
        }

        const parent = entry.node.parent;

        if (parent === null || !removed.has(parent)) {
          continue;
        }

        let target: NodeId | null = parent;
        const seen = new Set<string>();

        while (target !== null && removed.has(target) && !seen.has(target)) {
          seen.add(target);
          target = byId.get(target)?.node.parent ?? null;
        }

        core.push(entry.type.move(entry.node, { parent: target }));
      }

      for (const id of [...removed].toSorted((one, other) => depth(other) - depth(one))) {
        const entry = byId.get(id);

        if (entry !== undefined && !isStrokeEntry(entry) && isNodeKind(entry.type)) {
          core.push(entry.type.remove(entry.node));
        }
      }
    }

    if (core.length === 0) {
      return;
    }

    void open.edit(core).then(
      (answer) => {
        if (answer.status === "refused") {
          report(new Error(`${answer.message} ${answer.next}`.trim()));
        }
      },
      (cause: unknown) => {
        report(toError(cause));
      },
    );
  };

  const save = (id: string | null, ink: string) => {
    change([{ kind: "ink", id, ink }]);
  };

  const status = saveState.state === "saved" && saveState.why === null ? "Saved" : "Not saved";

  const isOpen =
    saveState.why !== "view_only" &&
    saveState.why !== "no_access" &&
    saveState.why !== "no_pass" &&
    saveState.why !== "cannot_load" &&
    saveState.why !== "page_too_old" &&
    saveState.why !== "too_many_people" &&
    saveState.why !== "loading";

  const { children, ...frameLook } = look;

  return createElement(
    Frame,
    {
      ...frameLook,
      marks,
      items,
      save,
      saveAll: (changes) => {
        change(changes.map(({ id, ink }) => ({ kind: "ink", id, ink })));
      },
      addAll: () => [],
      change,
      grab,
      letGo,
      status,
      isOpen,
    },
    createElement(Fragment, null, children, nodes),
  );
}

type OpeningProps = {
  readonly use: () => Use<Opened>;
  readonly report: (problem: Error) => void;
  readonly views: ReadonlyMap<string, unknown>;
  readonly look: CanvasLook;
};

function CanvasOpening({ use, report, views, look }: OpeningProps) {
  const state = useOpened({ use, report });

  if (state.name !== "live") {
    return createElement(Frame, {
      ...bareLook(look),
      marks: [],
      save: () => {},
      saveAll: () => {},
      addAll: () => [],
      status:
        state.name === "failed"
          ? "The drawing did not open. Load the page again."
          : "Opening the drawing",
      isOpen: false,
    });
  }

  return createElement(
    Around,
    { value: state.open },
    createElement(CanvasRoom, { open: state.open, views, look, report }),
  );
}

export function CanvasEditor<C extends AnyCanvas>(props: CanvasEditorProps<C>): ReactNode {
  const { canvas, views, room, report = reportError, ...look } = props;

  if (room.url !== undefined && room.id === undefined) {
    throw new TypeError("A drawing with its own url needs its own id.");
  }

  const id = room.id ?? canvas.name;
  const url = String(room.url ?? `/sanguine/canvas/${encodeURIComponent(canvas.name)}`);

  const { key, use } = sharedCanvas(canvas, { id, url, getPass: room.getPass }, () =>
    import("@sanguine.build/client/browser").then(({ openCanvas }) =>
      openCanvas(canvas, {
        id,
        url,
        report,
        ...(room.getPass === undefined ? null : { getPass: room.getPass }),
      }),
    ),
  );

  return createElement(CanvasOpening, {
    key,
    use,
    report,
    views: new Map(Object.entries(views)),
    look,
  });
}
