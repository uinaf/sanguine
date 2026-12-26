import type { AnyNode, NodeId } from "@sanguine.build/core/define";

import { call } from "../budget.ts";

export type Known = {
  readonly short: string;
  readonly id: NodeId;
  readonly type: AnyNode;
  /** Whether the agent has seen where the node lies, when it read it last. */
  sawPlace: boolean;
  shown?: string;
};

export type ShortIds = {
  /** How many more nodes this run can meet. */
  readonly left: () => number;
  /** `undefined` when this run has met too many nodes. */
  readonly add: (type: AnyNode, id: NodeId) => Known | undefined;
  readonly find: (short: string) => Known | undefined;
};

/** An id has 32 characters, and a model pays for each. So each run counts the nodes that it meets. */
export function newShortIds(most = call.runNodes): ShortIds {
  const byId = new Map<string, Known>();
  const byShort = new Map<string, Known>();

  return {
    left: () => most - byId.size,
    find: (short) => byShort.get(short),
    add: (type, id) => {
      const before = byId.get(id);

      if (before !== undefined || byId.size >= most) {
        return before;
      }

      const known = { short: `n${byId.size + 1}`, id, type, sawPlace: false };

      byId.set(id, known);
      byShort.set(known.short, known);

      return known;
    },
  };
}
