import { type EditState, openClient, type Picture } from "@sanguine.build/client";
import { openCore } from "@sanguine.build/core";
import type { CanvasObject, Change } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";

import { openDevice } from "./device.ts";

const unit = 64;
const start = { x: 80 * unit, y: 80 * unit };

const find = (id: string): HTMLElement =>
  parse(instance(HTMLElement), document.querySelector(`#${id}`));

const card = find("card");
const status = find("status");

type Place = { x: number; y: number };

let dragged: Place | undefined;
let lastMove: number | undefined;
let isCreating = false;

function fieldOf({ fields }: CanvasObject, name: string): number {
  const kind = fields.find((field) => field.name === name)?.value.kind;

  return kind?.case === "whole" ? kind.value : 0;
}

const placeOf = ({ objects }: Picture): Place | undefined => {
  const found = objects.find(({ id }) => id === "card");

  return found && { x: fieldOf(found, "x"), y: fieldOf(found, "y") };
};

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

const words: Record<EditState, string> = {
  open: "Not saved yet",
  sent: "Saving",
  saved: "Saved",
  refused: "Not saved. The server refused it",
  unknown: "Nobody knows if this is saved",
  "not sent": "Not saved",
};

function describe({ connection }: Picture, state: EditState | undefined): string {
  const move = state === undefined ? "Nothing to save" : words[state];

  return connection === "live" ? move : `${state === "sent" ? words.open : move}. No connection`;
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

const stateOfMove = ({ open }: Picture): EditState | undefined =>
  lastMove === undefined ? open.at(-1)?.state : client.edit(lastMove)?.state;

function draw(): void {
  const picture = client.picture();
  const place = dragged ?? placeOf(picture);

  card.hidden = place === undefined;

  if (place !== undefined) {
    card.style.translate = `${place.x / unit}px ${place.y / unit}px`;
  }

  status.textContent = describe(picture, dragged === undefined ? stateOfMove(picture) : "open");

  if (picture.connection === "live" && place === undefined && !isCreating) {
    isCreating = true;
    void client.change([create]);
  }
}

card.addEventListener("pointerdown", (down) => {
  const from = placeOf(client.picture());

  if (from === undefined) {
    return;
  }

  const move = ({ clientX, clientY }: PointerEvent) => {
    dragged = {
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
      dragged = undefined;
      draw();
    },
    { signal },
  );
  card.addEventListener(
    "pointerup",
    () => {
      const to = dragged;

      over.abort();

      if (to !== undefined) {
        void drop(to);
      }
    },
    { signal },
  );
});

async function drop({ x, y }: Place): Promise<void> {
  try {
    lastMove = await client.change([set("x", x), set("y", y)]);
  } catch (error) {
    console.error(error);
  }

  dragged = undefined;
  draw();
}

draw();
