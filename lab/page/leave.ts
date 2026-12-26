import { largestName } from "@sanguine.build/core/inside";
import type { Kept } from "@sanguine.build/client";
import { openTab } from "@sanguine.build/client/browser";
import { openPage, type Page } from "@sanguine.build/client/page";
import { type Change, type Edit, encodeEdit } from "@sanguine.build/proto/v1";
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

const onCanvas = { place: { parentId: "", order: Uint8Array.of(128) }, point: { x: 0, y: 0 } };

const createCard = (): Change => {
  moves += 1;

  return {
    seenUpTo: 0,
    kind: {
      case: "create",
      value: {
        objectId: crypto.randomUUID(),
        type: "card",
        ...onCanvas,
        fields: [{ name: "x", value: { kind: { case: "whole", value: moves } } }],
      },
    },
  };
};

const createLargeCard = (): Change => {
  const text = Array.from({ length: 1000 }, () => crypto.randomUUID()).join("");
  const field = { name: "text", value: { kind: { case: "text", value: text } } } as const;
  const value = { objectId: crypto.randomUUID(), type: "card", fields: [field], ...onCanvas };

  return { seenUpTo: 0, kind: { case: "create", value } };
};

const newEdit = (number: number): Edit => ({
  ...{
    clientId: "A",
    number,
    changes: [createCard()],
    run: 0,
    countsIn: "history",
    ...largestName,
  },
  digest: new Uint8Array(32),
});

const keptWith = (...edits: Kept["edits"]): Kept => ({
  ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3, edits, unseen: [] },
});

const saySteps = (kept: Kept | undefined): string =>
  `kept ${kept?.edits.map(({ edit, state }) => `${edit.number} ${state}`).join(", ")}`;

const writeAsBefore = (place: string, edit: Edit): Promise<void> =>
  new Promise((resolve, reject) => {
    const encoded = encodeEdit(edit);
    const opening = indexedDB.open(place);

    opening.addEventListener("success", () => {
      const store = opening.result;
      const writing = store.transaction("tabs", "readwrite");
      const tabs = writing.objectStore("tabs");
      const asked = tabs.getAllKeys();

      asked.addEventListener("success", () => {
        for (const key of asked.result.filter((name) => !String(name).startsWith("steps of "))) {
          const edits = encoded.ok ? [{ edit: new Uint8Array(encoded.bytes), state: "open" }] : [];

          tabs.put({ ...keptWith(), edits }, key);
        }
      });
      writing.addEventListener("complete", () => {
        store.close();
        resolve();
      });
      writing.addEventListener("abort", () => {
        reject(new Error("the older page did not write", { cause: writing.error }));
      });
    });
  });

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
  older: async () => {
    const { device, close } = await openTab({ url: "/canvas", id: "older", report: say });
    const [one, two] = [newEdit(1), newEdit(2)];

    await device.keep(keptWith({ edit: one, state: "open" }));
    await device.keep(keptWith({ edit: one, state: "sent" }));

    const noted = saySteps(await device.load());

    await writeAsBefore("sanguine older", two);
    status.textContent = `${noted}, then ${saySteps(await device.load())}`;
    await close();
  },
  meanwhile: async () => {
    const { device, close } = await openTab({ url: "/canvas", id: "meanwhile", report: say });
    const [one, two] = [newEdit(1), newEdit(2)];

    await device.keep(keptWith({ edit: one, state: "open" }));

    const reading = device.load();

    const writing = device.keep(
      keptWith({ edit: one, state: "open" }, { edit: two, state: "open" }),
    );

    const before = await reading;

    await writing;
    await device.keep(
      keptWith(...(before?.edits ?? []).map(({ edit }) => ({ edit, state: "sent" }) as const)),
    );
    status.textContent = saySteps(await device.load());
    await close();
  },
  overlap: async () => {
    const { device, close } = await openTab({ url: "/canvas", id: "overlap", report: say });
    const [one, two] = [newEdit(1), newEdit(2)];

    const [open, sent] = [
      { edit: one, state: "open" } as const,
      { edit: one, state: "sent" } as const,
    ];

    const first = device.keep(keptWith(open));
    const second = device.keep(keptWith(open, { edit: two, state: "open" }));

    await first;

    const third = device.keep(keptWith(sent));

    await Promise.all([second, third]);

    status.textContent = saySteps(await device.load());
    await close();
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
