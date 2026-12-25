import type { Change } from "@sanguine.build/proto/v1";

/** A head of the confirmed canvas. It counts only in its history. */
export type Confirmed = { readonly historyId: string; readonly position: number };

type Listed = {
  readonly nodes: ReadonlyArray<{ readonly id: string }>;
  readonly at: Confirmed;
  ids: ReadonlySet<string> | undefined;
};

export type Seen = {
  readonly one: (id: string, at: Confirmed) => void;
  /** Everything of one type that the canvas showed. It must keep the list as it is. */
  readonly all: (type: string, nodes: Listed["nodes"], at: Confirmed) => void;
  /** Says in each change up to where the agent had seen its object (E15). */
  readonly sign: (changes: ReadonlyArray<Change>, now: Confirmed) => ReadonlyArray<Change>;
};

/** What one agent has read. The last time counts. */
export function newSeen(): Seen {
  const ones = new Map<string, Confirmed>();
  const lists = new Map<string, Listed>();

  const isListed = (list: Listed, id: string): boolean => {
    list.ids ??= new Set(list.nodes.map((node) => node.id));

    return list.ids.has(id);
  };

  function positionOf(id: string, { historyId }: Confirmed): number {
    const one = ones.get(id);
    const reads = one === undefined ? [] : [one];

    for (const list of lists.values()) {
      if (isListed(list, id)) {
        reads.push(list.at);
      }
    }

    return reads.reduce(
      (last, read) => (read.historyId === historyId ? Math.max(last, read.position) : last),
      0,
    );
  }

  return {
    one: (id, at) => {
      ones.set(id, at);
    },
    all: (type, nodes, at) => {
      const before = lists.get(type);

      lists.set(type, { nodes, at, ids: before?.nodes === nodes ? before.ids : undefined });
    },
    sign: (changes, now) =>
      changes.map((change) => {
        const { kind } = change;

        return kind.case === "setField" || kind.case === "delete"
          ? { ...change, seenUpTo: positionOf(kind.value.objectId, now) }
          : change;
      }),
  };
}
