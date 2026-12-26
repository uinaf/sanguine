import type { Hold } from "@sanguine.build/client/inside";
import type { NodeId } from "@sanguine.build/core/define";
import { useEffect, useMemo } from "react";

import { type Opened, useAround, useRead } from "./hooks.ts";

export type Hand = {
  /** Agents are refused on this node now. A person can always edit, so never wait for it. */
  readonly isGranted: boolean;
  /** Call it when the person begins, for example in `onFocus` or `onPointerDown`. */
  readonly take: () => void;
  /** Call it after the last edit, without waiting for its answer. */
  readonly letGo: () => void;
};

function newHand(open: Opened, id: NodeId) {
  let hold: Hold | undefined;

  return {
    isGranted: () => hold?.isGranted() ?? false,
    take: () => {
      hold ??= open.hold([id]);
    },
    letGo: () => {
      hold?.letGo();
      hold = undefined;
    },
  };
}

/** Keeps agents away from a node while a person moves or changes it, until its component is gone. */
export function useHold({ id }: { readonly id: NodeId }): Hand {
  const open = useAround();
  const hand = useMemo(() => newHand(open, id), [open, id]);

  useEffect(() => hand.letGo, [hand]);

  return { isGranted: useRead(open, hand.isGranted), take: hand.take, letGo: hand.letGo };
}
