import type { Item, WrittenObject } from "@sanguine.build/client";
import { openPage, type PagePicture } from "@sanguine.build/client/page";
import { openCore } from "@sanguine.build/core";
import type { Change, Field } from "@sanguine.build/proto/v1";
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
const answers = find("answers");
const restart = find("restart");
const textField = parse(instance(HTMLTextAreaElement), document.querySelector("#text"));
const withoutText = "Move me";

type Place = { x: number; y: number };

const report = (problem: Error) => {
  console.error(problem);
};

function numberIn(fields: ReadonlyArray<Field>, name: string): number | undefined {
  const kind = fields.find((field) => field.name === name)?.value.kind;

  return kind?.case === "whole" ? kind.value : undefined;
}

function textIn(fields: ReadonlyArray<Field>): string | undefined {
  const kind = fields.find(({ name }) => name === "text")?.value.kind;

  return kind?.case === "text" ? kind.value : undefined;
}

const setFields = (changes: ReadonlyArray<Change>): ReadonlyArray<Field> =>
  changes.flatMap(({ kind }) => (kind.case === "setField" ? [kind.value.field] : []));

const textOf = ({ list, objects }: PagePicture): string =>
  list
    .filter((item) => item.state === "waiting" && item.step === "keeping")
    .map(({ changes }) => textIn(setFields(changes)))
    .findLast((written) => written !== undefined) ??
  textIn(objects.find(({ id }) => id === "card")?.fields ?? []) ??
  "";

const placeOf = (objects: ReadonlyArray<WrittenObject>): Place | undefined => {
  const found = objects.find(({ id }) => id === "card");

  return found && { x: numberIn(found.fields, "x") ?? 0, y: numberIn(found.fields, "y") ?? 0 };
};

function placeIn(changes: ReadonlyArray<Change>): Place | undefined {
  const fields = setFields(changes);

  const [x, y] = [numberIn(fields, "x"), numberIn(fields, "y")];

  return x === undefined || y === undefined ? undefined : { x, y };
}

const set = (name: keyof Place, value: number): Change => ({
  kind: {
    case: "setField",
    value: { objectId: "card", field: { name, value: { kind: { case: "whole", value } } } },
  },
});

const write = (value: string): Change => ({
  kind: {
    case: "setField",
    value: { objectId: "card", field: { name: "text", value: { kind: { case: "text", value } } } },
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

function ask(item: Item, place: Place | undefined): string {
  const target = placeIn(item.changes);
  const move = target === undefined ? "a change" : `a move to ${words(target)}`;
  const isElsewhere = target && place && words(target) !== words(place);

  return `${say(item, isCreation(item) ? "the card" : move)}${isElsewhere ? `. The card is at ${words(place)}` : ""}`;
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

const questionIn = ({ list }: PagePicture, place: Place | undefined): Item | undefined =>
  list.find((item) => isQuestion(item) && !(isCreation(item) && place));

const loading = "Loading the canvas";

type Seen = { isAsked: boolean; isDragged: boolean; wasLive: boolean };

function pauseIn({ isPaused, isClosedTabPaused }: PagePicture): string {
  if (isPaused) {
    return ". Your changes wait for a minute";
  }

  return isClosedTabPaused ? ". The changes of a closed tab wait for a minute" : "";
}

function describe(picture: PagePicture, { isAsked, isDragged, wasLive }: Seen): string {
  const { isStuck, list, hasMore } = picture;
  const has = (step: string) => list.some((item) => item.state === "waiting" && item.step === step);

  if (isStuck) {
    return "This page cannot show the canvas any more";
  }

  if (isAsked || has("keeping")) {
    const warning = has("keeping") ? ". Do not close this tab" : "";

    return `${isAsked ? "Needs your answer" : "Not saved yet"}${warning}`;
  }

  if (has("kept")) {
    return "Not saved yet";
  }

  if (has("sent")) {
    return pauseIn(picture) === "" ? "Saving" : "Not saved yet";
  }

  if (isDragged) {
    return "Moving";
  }

  if (hasMore) {
    return "Checking the work of a closed tab";
  }

  if (!wasLive) {
    return loading;
  }

  return list.every(isCreation) ? "Nothing to save" : "Saved";
}

function withConnection(said: string, picture: PagePicture, wasLive: boolean): string {
  const { connection, isStuck } = picture;
  const text = isStuck ? said : `${said}${pauseIn(picture)}`;

  if (connection === "live" || isStuck) {
    return text;
  }

  if (connection === "hello" && !wasLive) {
    return said === loading ? text : `${text}. ${loading}`;
  }

  return `${text}. No connection`;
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
  let askedKey: string | undefined;
  let wasLive = false;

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

  function newButton(text: string, answer: () => Promise<void>): HTMLElement {
    const button = document.createElement("button");

    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", ({ detail }) => {
      if (detail < 2) {
        answer().catch(report);
        draw();
      }
    });

    return button;
  }

  function answersTo({ key, changes }: Item): Array<HTMLElement> {
    const target = placeIn(changes);

    return [
      newButton(target === undefined ? "Try again" : `Move it to ${words(target)}`, async () => {
        await client.change(changes, key);
      }),
      newButton("Drop it", () => client.seen(key)),
    ];
  }

  function forgetSaved(): void {
    for (const { key } of client.picture().list.filter(({ state }) => state === "saved")) {
      client.seen(key).catch(report);
    }
  }

  function drawText(written: string): void {
    const shown = written === "" ? withoutText : written;

    if (card.textContent !== shown) {
      card.textContent = shown;
    }

    if (document.activeElement !== textField) {
      textField.value = written;
    }
  }

  function draw(): void {
    settleCard(client.picture());

    const picture = client.picture();
    const place = shownPlace(picture);

    card.hidden = place === undefined;
    textField.disabled = place === undefined;
    drawText(textOf(picture));

    if (place !== undefined) {
      card.style.translate = `${place.x / unit}px ${place.y / unit}px`;
    }

    const asked = questionIn(picture, place);

    wasLive ||= picture.connection === "live";

    const text = describe(picture, {
      ...{ isAsked: asked !== undefined, isDragged: drag !== undefined },
      wasLive,
    });

    answers.inert = !wasLive;
    status.textContent = withConnection(text, picture, wasLive);
    restart.hidden = !picture.isStuck;
    question.hidden = asked === undefined;
    questionText.textContent = asked === undefined ? "" : ask(asked, place);

    if (asked?.key !== askedKey) {
      askedKey = asked?.key;
      answers.replaceChildren(...(asked === undefined ? [] : answersTo(asked)));
    }
  }

  const moveTo = ({ x, y }: Place) => {
    client.change([set("x", x), set("y", y)]).catch(report);
    draw();
  };

  card.addEventListener("pointerdown", (down) => {
    const picture = client.picture();
    const from = shownPlace(picture);

    if (from === undefined || drag !== undefined) {
      return;
    }

    forgetSaved();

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

  textField.addEventListener("change", () => {
    forgetSaved();
    client.change([write(textField.value)]).catch(report);
    draw();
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
