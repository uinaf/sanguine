import {
  type EditState,
  openClient,
  type Picture,
  type UnresolvedEdit,
} from "@sanguine.build/client";
import { openCore } from "@sanguine.build/core";
import type { Change, Field } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";

import { openDevice } from "./device.ts";

const unit = 64;
const start = { x: 80 * unit, y: 80 * unit };

const find = (id: string): HTMLElement =>
  parse(instance(HTMLElement), document.querySelector(`#${id}`));

const button = (id: string): HTMLButtonElement => parse(instance(HTMLButtonElement), find(id));

const card = find("card");
const status = find("status");
const createAgain = find("create-again");
const lost = find("lost");
const lostText = find("lost-text");
const moveAgain = button("move-again");
const forget = button("forget");

type Place = { x: number; y: number };

type Try = { state: "keeping" | "failed" | number };

type Drop = Try & { place: Place };

let drag: Place | undefined;
let drops: Array<Drop> = [];
let creation: Try | undefined;

function numberIn(fields: ReadonlyArray<Field>, name: string): number | undefined {
  const kind = fields.find((field) => field.name === name)?.value.kind;

  return kind?.case === "whole" ? kind.value : undefined;
}

const placeOf = ({ objects }: Picture): Place | undefined => {
  const found = objects.find(({ id }) => id === "card");

  return found && { x: numberIn(found.fields, "x") ?? 0, y: numberIn(found.fields, "y") ?? 0 };
};

function placeIn(changes: ReadonlyArray<Change>): Place | undefined {
  const fields = changes.flatMap(({ kind }) =>
    kind.case === "setField" ? [kind.value.field] : [],
  );

  const [x, y] = [numberIn(fields, "x"), numberIn(fields, "y")];

  return x === undefined || y === undefined ? undefined : { x, y };
}

const set = (name: keyof Place, value: number): Change => ({
  kind: {
    case: "setField",
    value: { objectId: "card", field: { name, value: { kind: { case: "whole", value } } } },
  },
});

const create: Change = {
  kind: {
    case: "create",
    value: {
      objectId: "card",
      type: "card",
      fields: Object.entries(start).map(([name, value]) => ({
        name,
        value: { kind: { case: "whole", value } },
      })),
    },
  },
};

type Word = EditState | "keeping" | "failed" | "moving";

const words: Record<Word, string> = {
  refused: "Not saved. The server refused it",
  failed: "Not saved. This tab could not keep it",
  "not sent": "Not saved",
  unknown: "Nobody knows if this is saved",
  keeping: "Not saved yet. Do not close this tab",
  open: "Not saved yet",
  sent: "Saving",
  moving: "Moving",
  saved: "Saved",
};

const worstFirst: ReadonlyArray<Word> = [
  ...(["refused", "failed", "not sent", "unknown"] as const),
  ...(["keeping", "open", "sent", "moving", "saved"] as const),
];

const wordOf = ({ state }: Try): Word =>
  state === "keeping" || state === "failed" ? state : (client.edit(state)?.state ?? "unknown");

const isWaiting = (each: Try): boolean => ["keeping", "open", "sent"].includes(wordOf(each));

function describe({ connection, open }: Picture): string {
  const now = new Set([...drops.map(wordOf), ...open.map(({ state }) => state)]);

  if (drag !== undefined) {
    now.add("moving");
  }

  const worst = worstFirst.find((word) => now.has(word));
  const text = worst === undefined ? "Nothing to save" : words[worst];

  return connection === "live" ? text : `${worst === "sent" ? words.open : text}. No connection`;
}

const { protocol, host } = globalThis.location;
const module = await WebAssembly.compileStreaming(fetch("/core.wasm"));

const client = await openClient(
  {
    openCore: () => openCore(module),
    device: await openDevice(),
    clock: {
      sleep: (ms, stopped) =>
        new Promise((resolve) => {
          const timer = setTimeout(resolve, ms);

          stopped.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve();
            },
            { once: true },
          );
        }),
    },
    connect: ({ opened, received, closed }) => {
      const socket = new WebSocket(`${protocol === "https:" ? "wss" : "ws"}://${host}/canvas`);

      socket.binaryType = "arraybuffer";
      socket.addEventListener("open", opened);
      socket.addEventListener("close", closed);
      socket.addEventListener("message", ({ data }) => {
        received(new Uint8Array(parse(instance(ArrayBuffer), data)));
      });

      return {
        send: (message) => {
          socket.send(new Uint8Array(message));
        },
        close: () => {
          socket.close();
        },
      };
    },
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
    random: Math.random,
    report: (problem) => {
      console.error(problem);
    },
  },
  () => {
    requestAnimationFrame(draw);
  },
);

const shownPlace = (picture: Picture): Place | undefined =>
  drag ?? drops.findLast(({ state }) => state === "keeping")?.place ?? placeOf(picture);

function describeLost({ edit, state }: UnresolvedEdit): string {
  const { x, y } = placeIn(edit.changes) ?? {};
  const move = x === undefined || y === undefined ? "change" : `move to ${x / unit} ${y / unit}`;

  return state === "unknown" ? `Nobody knows if a ${move} was saved` : `A ${move} was not saved`;
}

function draw(): void {
  const picture = client.picture();
  const place = shownPlace(picture);
  const isMissing = picture.connection === "live" && place === undefined;

  if (isMissing && creation === undefined) {
    void createCard();
  } else if (place !== undefined && creation !== undefined && !isWaiting(creation)) {
    creation = undefined;
  }

  const isFailed = isMissing && creation !== undefined && !isWaiting(creation);
  const [lostEdit] = picture.unresolved;

  card.hidden = place === undefined;

  if (place !== undefined) {
    card.style.translate = `${place.x / unit}px ${place.y / unit}px`;
  }

  status.textContent = isFailed ? "The card could not be created" : describe(picture);
  createAgain.hidden = !isFailed;
  lost.hidden = lostEdit === undefined;
  lostText.textContent = lostEdit === undefined ? "" : describeLost(lostEdit);
  moveAgain.hidden = lostEdit === undefined || placeIn(lostEdit.edit.changes) === undefined;
}

async function attempt(it: Try, changes: ReadonlyArray<Change>): Promise<void> {
  draw();

  try {
    it.state = await client.change(changes);
  } catch (error) {
    console.error(error);
    it.state = "failed";
  }

  draw();
}

async function createCard(): Promise<void> {
  creation = { state: "keeping" };
  await attempt(creation, [create]);
}

async function dropAt(place: Place): Promise<Drop> {
  const drop: Drop = { place, state: "keeping" };

  drops.push(drop);
  await attempt(drop, [set("x", place.x), set("y", place.y)]);

  return drop;
}

async function decide(isWanted: boolean): Promise<void> {
  const [lostEdit] = client.picture().unresolved;
  const place = lostEdit && placeIn(lostEdit.edit.changes);

  if (lostEdit === undefined || (isWanted && place === undefined)) {
    return;
  }

  moveAgain.disabled = true;
  forget.disabled = true;

  try {
    if (!isWanted || place === undefined || (await dropAt(place)).state !== "failed") {
      await client.forget(lostEdit.edit.number);
    }
  } catch (error) {
    console.error(error);
  }

  moveAgain.disabled = false;
  forget.disabled = false;
  draw();
}

createAgain.addEventListener("click", () => {
  void createCard();
});

moveAgain.addEventListener("click", () => {
  void decide(true);
});

forget.addEventListener("click", () => {
  void decide(false);
});

card.addEventListener("pointerdown", (down) => {
  const from = shownPlace(client.picture());

  if (from === undefined || drag !== undefined) {
    return;
  }

  drops = drops.filter(isWaiting);

  const move = ({ clientX, clientY }: PointerEvent) => {
    drag = {
      x: from.x + Math.round((clientX - down.clientX) * unit),
      y: from.y + Math.round((clientY - down.clientY) * unit),
    };
    draw();
  };

  const over = new AbortController();
  const { signal } = over;

  card.setPointerCapture(down.pointerId);
  card.addEventListener("pointermove", move, { signal });
  card.addEventListener(
    "pointercancel",
    () => {
      over.abort();
      drag = undefined;
      draw();
    },
    { signal },
  );
  card.addEventListener(
    "pointerup",
    () => {
      const to = drag;

      over.abort();
      drag = undefined;

      if (to !== undefined) {
        void dropAt(to);
      }
    },
    { signal },
  );
});

draw();
