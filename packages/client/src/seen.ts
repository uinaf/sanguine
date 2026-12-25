import type { Change } from "@sanguine.build/proto/v1";

/** A head of the confirmed canvas. It counts only in its history. */
export type Confirmed = { readonly historyId: string; readonly position: number };

type Listed = {
  readonly nodes: ReadonlyArray<{ readonly id: string }>;
  readonly position: number;
  ids: ReadonlySet<string> | undefined;
};

export type Seen = {
  readonly one: (id: string, position: number) => void;
  /** Everything of one type, when the agent got all of it. The canvas must keep the list as it is. */
  readonly all: (type: string, nodes: Listed["nodes"], position: number) => void;
  /** Says in each change up to where the agent had seen its object (E15). */
  readonly sign: (changes: ReadonlyArray<Change>) => ReadonlyArray<Change>;
};

/** What an agent has read in one run, so all positions are from one history. The last time counts. */
export function newSeen(): Seen {
  const ones = new Map<string, number>();
  const lists = new Map<string, Listed>();

  const isListed = (list: Listed, id: string): boolean => {
    list.ids ??= new Set(list.nodes.map((node) => node.id));

    return list.ids.has(id);
  };

  function positionOf(id: string): number {
    let last = ones.get(id) ?? 0;

    for (const list of lists.values()) {
      if (list.position > last && isListed(list, id)) {
        last = list.position;
      }
    }

    return last;
  }

  return {
    one: (id, position) => {
      ones.set(id, position);
    },
    all: (type, nodes, position) => {
      const before = lists.get(type);

      lists.set(type, { nodes, position, ids: before?.nodes === nodes ? before.ids : undefined });
    },
    sign: (changes) =>
      changes.map((change) => {
        const { kind } = change;

        return kind.case === "setField" || kind.case === "delete"
          ? { ...change, seenUpTo: positionOf(kind.value.objectId) }
          : change;
      }),
  };
}
