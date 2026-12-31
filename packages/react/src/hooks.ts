import type { OpenCanvas } from "@sanguine.build/client/canvas";
import type { LiveCanvas, SaveState } from "@sanguine.build/client/inside";
import type { AnyCanvas, AnyNode, NodeId, NodeOf } from "@sanguine.build/core/define";
import { createContext, use, useSyncExternalStore } from "react";

export type Opened = LiveCanvas<AnyCanvas>;

export const Around = createContext<Opened | null>(null);

export function useAround(): Opened {
  const open = use(Around);

  if (open === null) {
    throw new Error("This component needs a <LiveCanvas> around it.");
  }

  return open;
}

/** What `read` gives must stay the same value while nothing changed. */
export const useRead = <T>(open: Pick<Opened, "subscribe">, read: () => T): T =>
  useSyncExternalStore(open.subscribe, read, read);

const isOn = <C extends AnyCanvas>(open: Opened, canvas: C): open is LiveCanvas<C> =>
  open.canvas === canvas;

function requireType({ canvas }: Opened, type: AnyNode): void {
  if (!canvas.nodes.includes(type)) {
    throw new Error(
      `${canvas.name} has no ${type.name} nodes. Add that type to nodes in defineCanvas.`,
    );
  }
}

export function useOpen<C extends AnyCanvas>(canvas: C): LiveCanvas<C> {
  const open = useAround();

  if (!isOn(open, canvas)) {
    throw new Error(`The <LiveCanvas> around this shows ${open.canvas.name}, not ${canvas.name}.`);
  }

  return open;
}

/** The open canvas. It does not render again by itself: read nodes with `useNodes`. */
export const useCanvas = <C extends AnyCanvas>(
  canvas: C,
): OpenCanvas<C> & Pick<LiveCanvas<C>, "initialize"> => useOpen(canvas);

/** One node, or null when it is not there or does not fit its definition. */
export function useNode<N extends AnyNode>(type: N, id: NodeId<N["name"]>): NodeOf<N> | null {
  const open = useAround();

  requireType(open, type);

  return useRead(open, () => open.get(type, id)) ?? null;
}

/**
 * All nodes of one type. A node stays the same value until something of it changes. Without `where`,
 * the list does too.
 */
export function useNodes<N extends AnyNode>(
  type: N,
  where?: (node: NodeOf<N>) => boolean,
): ReadonlyArray<NodeOf<N>> {
  const open = useAround();

  requireType(open, type);

  const nodes = useRead(open, () => open.list(type));

  return where === undefined ? nodes : nodes.filter(where);
}

/** How many saved nodes do not fit the definition, so `useNodes` does not have them. */
export function useLeftOut(type?: AnyNode): number {
  const open = useAround();

  if (type !== undefined) {
    requireType(open, type);
  }

  return useRead(open, () => open.leftOut(type));
}

export function useSaveState(): SaveState {
  const open = useAround();

  return useRead(open, open.saveState);
}
