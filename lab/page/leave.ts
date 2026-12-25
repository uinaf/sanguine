import { openTab } from "@sanguine.build/client/browser";
import { openPage, type Page } from "@sanguine.build/client/page";
import type { Change } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";

const find = (id: string): HTMLElement =>
  parse(instance(HTMLElement), document.querySelector(`#${id}`));

const status = find("status");
const problem = find("problem");
let page: Page | undefined;
let moves = 0;

const say = (error: Error) => {
  problem.textContent = error.message;
};

const open = async () =>
  openPage(await openTab({ url: "/canvas", id: "leave", report: say }), draw);

function draw(): void {
  if (page === undefined) {
    status.textContent = "closed";

    return;
  }

  const { connection, list, isClosedTabUnreadable } = page.picture();

  const states = [...new Set(list.map(({ state }) => state))].toSorted();

  status.textContent = [
    connection,
    ...states.map((name) => `${list.filter(({ state }) => state === name).length} ${name}`),
    ...(isClosedTabUnreadable ? ["a closed tab cannot be read"] : []),
  ].join(", ");
}

async function start(): Promise<void> {
  page = await open();
  draw();
}

const createCard = (): Change => {
  moves += 1;

  return {
    seenUpTo: 0,
    kind: {
      case: "create",
      value: {
        objectId: crypto.randomUUID(),
        type: "card",
        fields: [{ name: "x", value: { kind: { case: "whole", value: moves } } }],
      },
    },
  };
};

const createLargeCard = (): Change => {
  const text = Array.from({ length: 1000 }, () => crypto.randomUUID()).join("");
  const field = { name: "text", value: { kind: { case: "text", value: text } } } as const;
  const value = { objectId: crypto.randomUUID(), type: "card", fields: [field] };

  return { seenUpTo: 0, kind: { case: "create", value } };
};

const acts: Record<string, () => Promise<void>> = {
  open: start,
  move: async () => {
    await page?.add({ kind: "changes", changes: [createCard()] });
  },
  large: async () => {
    await page?.add({ kind: "changes", changes: [createLargeCard()] });
  },
  leave: async () => {
    const last = page;

    page = undefined;
    draw();
    await last?.close();
  },
  again: async () => {
    const [added, closed] = [
      page?.add({ kind: "changes", changes: [createCard()] }),
      page?.close(),
    ];

    await Promise.all([start(), added, closed]);
  },
  twice: async () => {
    await open();
  },
};

let clicks = 0;

for (const [id, act] of Object.entries(acts)) {
  find(id).addEventListener("click", () => {
    act()
      .catch(say)
      .finally(() => {
        document.body.dataset["clicks"] = String((clicks += 1));
      });
  });
}
