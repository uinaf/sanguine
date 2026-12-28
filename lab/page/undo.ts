import type { Item, Work } from "@sanguine.build/client";
import { openTab } from "@sanguine.build/client/browser";
import { openPage } from "@sanguine.build/client/page";

const problems: Array<string> = [];

const page = await openPage(
  await openTab({
    ...{ url: "/canvas", id: "undo" },
    report: ({ message, cause }) => {
      problems.push(`${message}: ${String(cause)}`);
    },
  }),
  () => {},
);

const card = {
  ...{ objectId: "card", type: "card", fields: [] },
  place: { parentId: "", order: Uint8Array.of(128) },
  point: { x: 0, y: 0 },
};

const works = {
  text: {
    kind: "changes",
    changes: [
      {
        seenUpTo: 0,
        kind: { case: "create", value: card },
      },
    ],
  },
  "undo 2": { kind: "undo", target: 2 },
  "undo 3": { kind: "undo", target: 3 },
  "stop 3": { kind: "end", target: 3, reason: "stopped" },
} satisfies Record<string, Work>;

export type Asked = keyof typeof works;

const pageApi = {
  add: (what: Asked): Promise<string> => page.add(works[what]),
  again: (key: string, what: Asked): Promise<string> => page.add(works[what], key).catch(String),
  drop: (key: string): Promise<void> => page.seen(key),
  list: (): ReadonlyArray<Omit<Item, "work">> =>
    page.picture().list.map(({ work: _, ...item }) => item),
  look: () => {
    const { connection, runs, mayUndo } = page.picture();

    return { connection, runs: runs.length, mayUndo, problems };
  },
};

export type PageApi = typeof pageApi;

Object.assign(globalThis, { pageApi });

document.title = "open";
