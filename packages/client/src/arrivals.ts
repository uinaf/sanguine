import type { Client, Item } from "./client.ts";
import { savedAt } from "./meaning.ts";
import { createdIn } from "./needs.ts";

export type Arrival = "sent" | "closed" | "saved" | "read";

/** E12. A reply can arrive before the entry that adds a node to this page. */
export function savedHere(
  own: Client,
  mine: ReadonlyArray<Item>,
  others: ReadonlyArray<Item> = [],
  coming = new Map<string, Arrival>(),
) {
  const here = own.confirmed();
  const historyId = own.history();

  function hasRead(item: Item): boolean {
    const at = savedAt.get(item);

    return at !== undefined && here.historyId === at.historyId && here.position >= at.position;
  }

  function onThisPage(item: Item, fromHere: boolean): Item {
    if (item.state !== "saved" || item.work.kind !== "changes") {
      return item;
    }

    if (
      item.position !== undefined &&
      here.historyId === historyId &&
      here.position >= item.position
    ) {
      return item;
    }

    if (fromHere && historyId !== "" && own.savedIn(item.key) !== historyId) {
      return item;
    }

    const nodes = createdIn(item.work.changes);
    const how = hasRead(item) ? "read" : "saved";

    for (const node of nodes) {
      coming.set(node, how);
    }

    return nodes.length && item.position !== undefined ? { ...item, position: undefined } : item;
  }

  return {
    list: [
      ...mine.map((item) => onThisPage(item, true)),
      ...others.map((item) => onThisPage(item, false)),
    ],
    arriving: coming,
  };
}

export function withoutClosedTabs(own: Client) {
  return {
    ...own,
    picture: () => {
      const mine = own.picture();

      return { ...mine, ...savedHere(own, mine.list) };
    },
  };
}
