import type { Item, WrittenObject } from "@sanguine.build/client";
import { openTab } from "@sanguine.build/client/browser";
import type { PagePicture } from "@sanguine.build/client/page";
import type { Change, Field } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";

import { loadProblem, pauseIn } from "./pause.ts";
import { changesOf } from "../work.ts";
import { openDrawn, type Opened } from "./silence.ts";
import { canReload, sayProblem, versionIn, unreadable } from "./versions.ts";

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
    .map(({ work }) => textIn(setFields(changesOf(work))))
    .findLast((written) => written !== undefined) ??
  textIn(objects.get("card")?.fields ?? []) ??
  "";

const placeOf = (objects: ReadonlyMap<string, WrittenObject>): Place | undefined => {
  const found = objects.get("card");

  return found && { x: numberIn(found.fields, "x") ?? 0, y: numberIn(found.fields, "y") ?? 0 };
};

function placeIn(changes: ReadonlyArray<Change>): Place | undefined {
  const fields = setFields(changes);

  const [x, y] = [numberIn(fields, "x"), numberIn(fields, "y")];

  return x === undefined || y === undefined ? undefined : { x, y };
}

const set = (name: keyof Place, value: number): Change => ({
  seenUpTo: 0,
  kind: {
    case: "setField",
    value: { objectId: "card", field: { name, value: { kind: { case: "whole", value } } } },
  },
});

const write = (value: string): Change => ({
  seenUpTo: 0,
  kind: {
    case: "setField",
    value: { objectId: "card", field: { name: "text", value: { kind: { case: "text", value } } } },
  },
});

const create: Change = {
  seenUpTo: 0,
  kind: {
    case: "create",
    value: {
      objectId: "card",
      type: "card",
      ...{ place: { parentId: "", order: Uint8Array.of(128) }, point: { x: 0, y: 0 } },
      fields: Object.entries(start).map(([name, value]) => ({
        name,
        value: { kind: { case: "whole", value } },
      })),
    },
  },
};

const isCreation = ({ work }: Item): boolean =>
  changesOf(work).some(({ kind }) => kind.case === "create");

const words = ({ x, y }: Place): string => `${x / unit} ${y / unit}`;

function ask(item: Item, place: Place | undefined): string {
  const target = placeIn(changesOf(item.work));
  const move = target === undefined ? "a change" : `a move to ${words(target)}`;
  const isElsewhere = target && place && words(target) !== words(place);

  return `${say(item, isCreation(item) ? "the card" : move)}${isElsewhere ? `. The card is at ${words(place)}` : ""}`;
}

function say(item: Item, what: string): string {
  switch (item.state) {
    case "left":
      return `A closed tab has ${what} that was not saved`;
    case "unknown":
      return `Nobody can tell any more if ${what} was saved`;
    case "refused":
      switch (item.reason) {
        case "not kept":
          return `This tab could not keep ${what}`;
        case "not saved":
          return `Nobody saved ${what}`;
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
    return pauseIn(picture) === "" && picture.tooOld === undefined ? "Saving" : "Not saved yet";
  }

  if (isDragged) {
    return "Moving";
  }

  if (hasMore) {
    return "Checking the work of a closed tab";
  }

  if (picture.isClosedTabUnreadable) {
    return unreadable;
  }

  if (!wasLive) {
    return loading;
  }

  return list.every(isCreation) ? "Nothing to save" : "Saved";
}

function withConnection(said: string, picture: PagePicture, isLoading: boolean): string {
  const problem = loadProblem(picture);

  if (problem !== undefined) {
    return problem;
  }

  const { connection, isStuck } = picture;
  const text = isStuck ? said : `${said}${pauseIn(picture)}`;

  if (connection === "live" || isStuck) {
    return text;
  }

  if (connection === "hello" && isLoading) {
    return said === loading ? text : `${text}. ${loading}`;
  }

  return `${text}${picture.tooOld === undefined ? ". No connection" : versionIn(picture)}`;
}

function run({ client, isSilent }: Opened): () => void {
  let drag: Place | undefined;
  let askedKey: string | undefined;
  let retry: HTMLButtonElement | undefined;
  let wasLive = false;

  const shownPlace = ({ list, objects }: PagePicture): Place | undefined =>
    drag ??
    list
      .filter((item) => item.state === "waiting" && item.step === "keeping")
      .map(({ work }) => placeIn(changesOf(work)))
      .findLast((place) => place !== undefined) ??
    placeOf(objects);

  function settleCard({ connection, list, objects }: PagePicture): void {
    const creations = list.filter(isCreation);

    if (placeOf(objects) !== undefined) {
      for (const { key } of creations.filter(({ state }) => state !== "waiting")) {
        client.seen(key).catch(report);
      }
    } else if (connection === "live" && creations.length === 0) {
      client.add({ kind: "changes", changes: [create] }).catch(report);
    }
  }

  function newButton(text: string, answer: () => Promise<void>): HTMLButtonElement {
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

  function answersTo({ key, work }: Item): Array<HTMLButtonElement> {
    const target = placeIn(changesOf(work));

    return [
      newButton(target === undefined ? "Try again" : `Move it to ${words(target)}`, async () => {
        await client.add(work, key);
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
    status.textContent = withConnection(text, picture, !wasLive && !isSilent());
    restart.hidden = !picture.isStuck && !canReload(picture);
    question.hidden = asked === undefined;
    questionText.textContent = asked === undefined ? "" : ask(asked, place);

    if (asked?.key !== askedKey) {
      askedKey = asked?.key;
      const choices = asked === undefined ? [] : answersTo(asked);
      retry = choices[0];
      answers.replaceChildren(...choices);
    }

    if (retry) {
      retry.disabled = asked?.isChecking === true;
    }
  }

  const moveTo = ({ x, y }: Place) => {
    client.add({ kind: "changes", changes: [set("x", x), set("y", y)] }).catch(report);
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
    client.add({ kind: "changes", changes: [write(textField.value)] }).catch(report);
    draw();
  });

  return draw;
}

restart.addEventListener("click", () => {
  globalThis.location.reload();
});

let draw = () => {};

try {
  const tab = await openTab({ url: "/canvas", id: "lab", report });

  draw = run(
    await openDrawn(tab, () => {
      draw();
    }),
  );
  draw();
} catch (error) {
  const problem = sayProblem(Error.isError(error) ? error.name : "");

  console.error(error);
  status.textContent = problem;
  restart.hidden = false;
}
