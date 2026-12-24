import type { Item } from "@sanguine.build/client";
import { openPage, type PagePicture } from "@sanguine.build/client/page";
import { openCore } from "@sanguine.build/core";
import type { CanvasObject, Change, Field } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";

import { openDevice } from "./device.ts";

const unit = 64;
const start = { x: 80 * unit, y: 80 * unit };

const find = (id: string): HTMLElement =>
  parse(instance(HTMLElement), document.querySelector(`#${id}`));

const card = find("card");
const status = find("status");
const question = find("question");
const questionText = find("question-text");
const again = find("again");
const drop = find("drop");
const restart = find("restart");

type Place = { x: number; y: number };

const report = (problem: Error) => {
  console.error(problem);
};

function numberIn(fields: ReadonlyArray<Field>, name: string): number | undefined {
  const kind = fields.find((field) => field.name === name)?.value.kind;

  return kind?.case === "whole" ? kind.value : undefined;
}

const placeOf = (objects: ReadonlyArray<CanvasObject>): Place | undefined => {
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

const isCreation = ({ changes }: Item): boolean =>
  changes.some(({ kind }) => kind.case === "create");

const words = ({ x, y }: Place): string => `${x / unit} ${y / unit}`;

function ask(item: Item, place: Place | undefined): { text: string; button: string } {
  const target = placeIn(item.changes);
  const move = target === undefined ? "a change" : `a move to ${words(target)}`;
  const what = isCreation(item) ? "the card" : move;
  const isElsewhere = target && place && words(target) !== words(place);

  const button = target === undefined ? "Try again" : `Move it to ${words(target)}`;

  return {
    text: `${say(item, what)}${isElsewhere ? `. The card is at ${words(place)}` : ""}`,
    button,
  };
}

function say(item: Item, what: string): string {
  switch (item.state) {
    case "left":
      return `A closed tab has ${what} that was not saved`;
    case "unknown":
      return `Nobody knows if ${what} was saved`;
    case "refused":
      switch (item.reason) {
        case "not kept":
          return `This tab could not keep ${what}`;
        case "not sent":
          return `Nobody sent ${what}`;
        default:
          return `The server refused ${what}`;
      }

    default:
      return "";
  }
}

const isQuestion = ({ state }: Item): boolean => ["left", "unknown", "refused"].includes(state);

function describe({ connection, isStuck, list, hasMore }: PagePicture, isDragged: boolean): string {
  const has = (step: string) => list.some((item) => item.state === "waiting" && item.step === step);

  if (isStuck) {
    return "This page cannot show the canvas any more";
  }

  if (has("keeping")) {
    return "Not saved yet. Do not close this tab";
  }

  if (has("kept") || (has("sent") && connection !== "live")) {
    return "Not saved yet";
  }

  if (has("sent")) {
    return "Saving";
  }

  if (isDragged) {
    return "Moving";
  }

  if (list.some(isQuestion)) {
    return "Not saved";
  }

  if (hasMore) {
    return "A closed tab has work that is not saved";
  }

  return list.every(isCreation) ? "Nothing to save" : "Saved";
}

const { protocol, host } = globalThis.location;

async function open(kept: Awaited<ReturnType<typeof openDevice>>, onChange: () => void) {
  const module = await WebAssembly.compileStreaming(fetch("/core.wasm"));

  return openPage(
    {
      openCore: () => openCore(module),
      ...kept,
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
      report,
    },
    onChange,
  );
}

function run(client: Awaited<ReturnType<typeof open>>): () => void {
  let drag: Place | undefined;
  let asked: Item | undefined;

  const shownPlace = ({ list, objects }: PagePicture): Place | undefined =>
    drag ??
    list
      .filter((item) => item.state === "waiting" && item.step === "keeping")
      .map(({ changes }) => placeIn(changes))
      .findLast((place) => place !== undefined) ??
    placeOf(objects);

  function settleCard({ connection, list, objects }: PagePicture): void {
    const creations = list.filter(isCreation);

    if (placeOf(objects) !== undefined) {
      for (const { key } of creations.filter(({ state }) => state !== "waiting")) {
        client.seen(key).catch(report);
      }
    } else if (connection === "live" && creations.length === 0) {
      client.change([create]).catch(report);
    }
  }

  function draw(): void {
    settleCard(client.picture());

    const picture = client.picture();
    const place = shownPlace(picture);

    card.hidden = place === undefined;

    if (place !== undefined) {
      card.style.translate = `${place.x / unit}px ${place.y / unit}px`;
    }

    const text = describe(picture, drag !== undefined);

    const isLive = picture.connection === "live";

    status.textContent = isLive || picture.isStuck ? text : `${text}. No connection`;
    restart.hidden = !picture.isStuck;
    asked = picture.list.find((item) => isQuestion(item) && !(isCreation(item) && place));
    question.hidden = asked === undefined;

    const words = asked && ask(asked, place);

    questionText.textContent = words?.text ?? "";
    again.textContent = words?.button ?? "";
  }

  const moveTo = ({ x, y }: Place) => {
    client.change([set("x", x), set("y", y)]).catch(report);
    draw();
  };

  const onAnswer = (button: HTMLElement, answer: (item: Item) => Promise<void>) => {
    button.addEventListener("click", ({ detail }) => {
      if (asked !== undefined && detail < 2) {
        answer(asked).catch(report);
        draw();
      }
    });
  };

  onAnswer(again, async ({ key, changes }) => {
    await client.change(changes, key);
  });
  onAnswer(drop, ({ key }) => client.seen(key));

  card.addEventListener("pointerdown", (down) => {
    const picture = client.picture();
    const from = shownPlace(picture);

    if (from === undefined || drag !== undefined) {
      return;
    }

    for (const { key } of picture.list.filter(({ state }) => state === "saved")) {
      client.seen(key).catch(report);
    }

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
          moveTo(to);
        }
      },
      { signal },
    );
  });

  return draw;
}

restart.addEventListener("click", () => {
  globalThis.location.reload();
});

let draw = () => {};

let problem = "The browser does not let this page keep your work";

try {
  const kept = await openDevice();

  problem = "This page cannot start";
  draw = run(
    await open(kept, () => {
      requestAnimationFrame(() => {
        draw();
      });
    }),
  );
  draw();
} catch (error) {
  console.error(error);
  status.textContent = problem;
  restart.hidden = false;
}
