import type { SaveState } from "@sanguine.build/client/inside";
import type { AnyCanvas, AnyNode, NodeOf, NodesIn } from "@sanguine.build/core/define";
import {
  type ComponentType,
  createElement,
  memo,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useState,
} from "react";

import { offlineAfterMs } from "./budget.ts";
import { Around, type Opened, useRead } from "./hooks.ts";
import { newOrder } from "./order.ts";
import type { Use } from "./share.ts";

export type NodeProps<N extends AnyNode> = { readonly node: NodeOf<N> };

export type Views<C extends AnyCanvas> = {
  readonly [N in NodesIn<C> as N["name"]]: ComponentType<NodeProps<N>>;
};

export type OpenedState =
  | { readonly name: "opening" }
  | { readonly name: "loading"; readonly open: Opened }
  | { readonly name: "live"; readonly open: Opened }
  | { readonly name: "failed"; readonly keepsNothing: boolean };

type Opening = {
  readonly use: () => Use<Opened>;
  readonly report: (problem: Error) => void;
};

const toError = (cause: unknown): Error =>
  Error.isError(cause) ? cause : new Error("the canvas did not open", { cause });

export function useOpened({ use, report }: Opening): OpenedState {
  const [state, setState] = useState<OpenedState>({ name: "opening" });
  const begin = useEffectEvent(use);
  const fail = useEffectEvent(report);

  useEffect(() => {
    let isOver = false;
    const { opened: opening, leave } = begin();

    const show = (next: OpenedState): void => {
      if (!isOver) {
        setState(next);
      }
    };

    async function follow(): Promise<void> {
      const opened = await opening;

      show({ name: "loading", open: opened });
      await opened.loaded;
      show({ name: "live", open: opened });
    }

    follow().catch((cause: unknown) => {
      if (!isOver) {
        const error = toError(cause);

        fail(error);
        show({ name: "failed", keepsNothing: error.name === "DeviceUnavailable" });
      }
    });

    return () => {
      isOver = true;
      leave().catch((cause: unknown) => {
        fail(toError(cause));
      });
    };
  }, []);

  return state;
}

const useIsLate = (ms: number): boolean => {
  const [isLate, setIsLate] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLate(true);
    }, ms);

    return () => {
      clearTimeout(timer);
    };
  }, [ms]);

  return isLate;
};

const say = (words: ReactNode): ReactNode => createElement("p", { role: "status" }, words);

function Loading({ open }: { readonly open: Opened }): ReactNode {
  const { state, why }: SaveState = useRead(open, open.saveState);
  const isLate = useIsLate(offlineAfterMs);

  if (why === "cannot_load") {
    const waiting = state === "on_this_device" ? " Your changes wait on this device." : "";

    return `This page cannot show the canvas right now. A saved change stops it. It tries again by itself.${waiting}`;
  }

  if (why === "page_too_old") {
    return "This page is too old for its server. Load it again.";
  }

  if (why === "too_many_people") {
    return "Too many people are on this canvas. It opens as soon as somebody leaves.";
  }

  if (why === "no_access") {
    return "You have no access to this canvas.";
  }

  if (why === "no_pass") {
    return "This page cannot check who you are right now. The canvas opens as soon as it can.";
  }

  return isLate && why === "offline"
    ? "No connection. The canvas opens as soon as there is one."
    : "Opening the canvas";
}

const isView = <N extends AnyNode>(view: unknown, _: N): view is ComponentType<NodeProps<N>> =>
  view !== undefined;

type FrameProps = {
  readonly node: NodeOf<AnyNode>;
  readonly View: ComponentType<NodeProps<AnyNode>>;
};

const Frame = memo(function Frame({ node, View }: FrameProps): ReactNode {
  const { x: left, y: top, width, height } = node;

  return createElement(
    "div",
    { style: { position: "absolute", left, top, width, height } },
    createElement(View, { node }),
  );
});

type BoardProps = { readonly open: Opened; readonly views: ReadonlyMap<string, unknown> };

function viewOf<N extends AnyNode>(
  views: BoardProps["views"],
  type: N,
): ComponentType<NodeProps<N>> {
  const view = views.get(type.name);

  if (!isView(view, type)) {
    throw new Error(`views has no component for ${type.name}.`);
  }

  return view;
}

type Edges = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

function edgesOf(open: Opened): Edges {
  const nodes = open.canvas.nodes.flatMap((type) => open.list(type));

  const { left, top, right, bottom } = nodes.reduce(
    (all, { x, y, width, height }) => ({
      left: Math.min(all.left, x),
      top: Math.min(all.top, y),
      right: Math.max(all.right, x + width),
      bottom: Math.max(all.bottom, y + height),
    }),
    { left: 0, top: 0, right: 0, bottom: 0 },
  );

  return { left, top, width: right - left, height: bottom - top };
}

function useEdges(open: Opened): Edges {
  const text = useRead(open, () => {
    const { left, top, width, height } = edgesOf(open);

    return [left, top, width, height].join(" ");
  });

  const [left = 0, top = 0, width = 0, height = 0] = text.split(" ").map(Number);

  return { left, top, width, height };
}

function Board({ open, views }: BoardProps): ReactNode {
  const { left, top, width, height } = useEdges(open);
  const [read] = useState(() => newOrder(open));
  const placed = useRead(open, read);

  open.canvas.nodes.forEach((type) => viewOf(views, type));

  return createElement(
    "div",
    { style: { position: "relative", width, height } },
    createElement(
      "div",
      { style: { position: "absolute", left: -left, top: -top } },
      placed.map(({ type, node }) =>
        createElement(Frame, { key: node.id, node, View: viewOf(views, type) }),
      ),
    ),
  );
}

export type ShownProps = Opening & Pick<BoardProps, "views"> & { readonly children?: ReactNode };

export function Shown({ use, report, views, children }: ShownProps): ReactNode {
  const state = useOpened({ use, report });

  switch (state.name) {
    case "opening":
      return say("Opening the canvas");
    case "loading":
      return say(createElement(Loading, { open: state.open }));
    case "failed":
      return say(
        state.keepsNothing
          ? "This browser does not let the page keep your work, for example in a private window. So the canvas does not open."
          : "The canvas did not open. Load the page again.",
      );
    case "live":
      return createElement(
        Around,
        { value: state.open },
        children,
        createElement(Board, { open: state.open, views }),
      );
  }
}
