import type { Item } from "@sanguine.build/client";
import { openTab } from "@sanguine.build/client/browser";
import type { PagePicture } from "@sanguine.build/client/page";
import type { Change } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";

import { type Card, cardsIn, firstWeek, lastWeek, newCards, setWeek, weeksIn } from "../cards.ts";
import { loadProblem, pauseIn } from "./pause.ts";
import { changesOf } from "../work.ts";
import { openDrawn, type Opened } from "./silence.ts";
import { canReload, sayProblem, versionIn, unreadable } from "./versions.ts";

const find = (id: string): HTMLElement =>
  parse(instance(HTMLElement), document.querySelector(`#${id}`));

const cardList = find("cards");
const planner = find("planner");
const ask = parse(instance(HTMLButtonElement), find("ask"));
const askNote = find("ask-note");
const fill = find("fill");
const status = find("status");
const restart = find("restart");
const question = find("question");
const questionText = find("question-text");
const answers = find("answers");

const report = (problem: Error) => {
  console.error(problem);
};

const isCreation = ({ work }: Item): boolean =>
  changesOf(work).some(({ kind }) => kind.case === "create");

const isQuestion = ({ state }: Item): boolean => ["left", "unknown", "refused"].includes(state);

function sayQuestion(item: Item, cards: ReadonlyArray<Card>): string {
  const [[id, week] = []] = weeksIn(changesOf(item.work));
  const title = cards.find((card) => card.id === id)?.title ?? id;
  const what = isCreation(item) ? "the new cards" : `week ${week} for "${title}"`;

  switch (item.state) {
    case "left":
      return `A closed tab has ${what}, and nobody saved that`;
    case "unknown":
      return `Nobody can tell any more if ${what} was saved`;
    default:
      return `Not saved: ${what}`;
  }
}

function describe(picture: PagePicture, wasLive: boolean): string {
  const { isStuck, list, hasMore } = picture;
  const has = (step: string) => list.some((item) => item.state === "waiting" && item.step === step);

  if (isStuck) {
    return "This page cannot show the canvas any more";
  }

  if (has("keeping")) {
    return "Not saved yet. Do not close this tab";
  }

  if (list.some(isQuestion)) {
    return "Needs your answer";
  }

  if (has("kept")) {
    return "Not saved yet";
  }

  if (has("sent")) {
    return pauseIn(picture) === "" && picture.tooOld === undefined ? "Saving" : "Not saved yet";
  }

  if (hasMore) {
    return "Checking the work of a closed tab";
  }

  if (picture.isClosedTabUnreadable) {
    return unreadable;
  }

  if (!wasLive) {
    return "Loading the canvas";
  }

  return list.length === 0 ? "Nothing to save" : "Saved";
}

function newRow(id: string, choose: (week: number) => void) {
  const [row, title, week, writer] = [
    document.createElement("li"),
    document.createElement("span"),
    document.createElement("select"),
    document.createElement("span"),
  ];

  for (let each = firstWeek; each <= lastWeek; each += 1) {
    week.add(new Option(`Week ${each}`, String(each)));
  }

  row.id = id;
  writer.className = "writer";
  week.addEventListener("change", () => {
    choose(Number(week.value));
  });
  row.append(title, week, writer);

  return { row, title, week, writer };
}

const askNotes = {
  no: "",
  waits: "The planner begins.",
  busy: "The planner was already at work when you asked. You can ask again.",
  nothing: "The planner changed nothing. You can ask again.",
  lost: "No card has a week from the planner. You can ask again.",
};

async function askPlanner(): Promise<keyof typeof askNotes> {
  const answer = await fetch("/board/agent", { method: "POST" });

  if (answer.status === 409) {
    return "busy";
  }

  if (!answer.ok || answer.status === 204) {
    return "lost";
  }

  return Number(await answer.text()) > 0 ? "no" : "nothing";
}

function openWork({ list, hasMore }: PagePicture): string {
  if (list.some(isQuestion)) {
    return "Answer the question about your change first.";
  }

  return hasMore || list.some(({ state }) => state === "waiting")
    ? "Your changes are saved first."
    : "";
}

function run({ client, isSilent }: Opened): () => void {
  const rows = new Map<string, ReturnType<typeof newRow>>();
  let wasLive = false;
  let asked: keyof typeof askNotes = "no";
  let askedKey: string | undefined;
  let retry: HTMLButtonElement | undefined;

  function change(changes: ReadonlyArray<Change>): void {
    for (const { key } of client.picture().list.filter(({ state }) => state === "saved")) {
      client.seen(key).catch(report);
    }

    client.add({ kind: "changes", changes }).catch(report);
    draw();
  }

  function drawCards(cards: ReadonlyArray<Card>, list: ReadonlyArray<Item>): void {
    const chosen = new Map(
      list
        .filter((item) => item.state === "waiting" && item.step === "keeping")
        .flatMap(({ work }) => weeksIn(changesOf(work))),
    );

    for (const card of cards) {
      const known = rows.get(card.id);

      const { row, title, week, writer } =
        known ??
        newRow(card.id, (value) => {
          change([setWeek(card.id, value)]);
        });

      const value = String(chosen.get(card.id) ?? card.week);
      const isPlanned = card.isPlanned && !chosen.has(card.id);

      if (known === undefined) {
        rows.set(card.id, { row, title, week, writer });
        cardList.append(row);
      }

      title.textContent = card.title;
      week.ariaLabel = `Week of ${card.title}`;
      row.classList.toggle("planned", isPlanned);
      writer.textContent = isPlanned ? "set by the planner" : "";

      if (week.value !== value) {
        week.value = value;
      }
    }
  }

  function noteFor(count: number, open: string): string {
    if (count > 0) {
      return `The planner set the week of ${count} cards. You can ask again when no card has a week from the planner.`;
    }

    return open === "" ? askNotes[asked] : open;
  }

  function drawPlanner(cards: ReadonlyArray<Card>, isLive: boolean, open: string): void {
    const count = cards.filter(({ isPlanned }) => isPlanned).length;

    if (count > 0) {
      asked = "no";
    } else if (!isLive && asked !== "no") {
      asked = "lost";
    }

    planner.hidden = cards.length === 0;
    ask.disabled = !isLive || open !== "" || asked === "waits" || count > 0;

    askNote.textContent = isLive ? noteFor(count, open) : "";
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

  function drawQuestion(item: Item | undefined, cards: ReadonlyArray<Card>): void {
    question.hidden = item === undefined;
    questionText.textContent = item === undefined ? "" : sayQuestion(item, cards);
    answers.inert = !wasLive;

    if (item?.key !== askedKey) {
      askedKey = item?.key;
      retry =
        item &&
        newButton("Try again", async () => {
          await client.add(item.work, item.key);
        });
      answers.replaceChildren(
        ...(item && retry ? [retry, newButton("Drop it", () => client.seen(item.key))] : []),
      );
    }

    if (retry) {
      retry.disabled = item?.isChecking === true;
    }
  }

  function draw(): void {
    const picture = client.picture();
    const { connection, isStuck, list } = picture;
    const cards = cardsIn(picture);
    const isLive = connection === "live";

    wasLive ||= isLive;
    fill.hidden = !isLive || cards.length > 0 || list.some(isCreation);
    restart.hidden = !isStuck && !canReload(picture);
    drawCards(cards, list);
    drawPlanner(cards, isLive, openWork(picture));
    drawQuestion(list.find(isQuestion), cards);

    const isQuiet = isLive || isStuck || (connection === "hello" && !wasLive && !isSilent());
    const why = picture.tooOld === undefined ? ". No connection" : versionIn(picture);

    status.textContent =
      loadProblem(picture) ??
      `${describe(picture, wasLive)}${pauseIn(picture)}${isQuiet ? "" : why}`;
  }

  fill.addEventListener("click", () => {
    change(newCards());
  });

  ask.addEventListener("click", () => {
    asked = "waits";
    draw();
    askPlanner()
      .catch(() => "lost" as const)
      .then((end) => {
        asked = end;
        draw();
      })
      .catch(report);
  });

  return draw;
}

restart.addEventListener("click", () => {
  globalThis.location.reload();
});

let draw = () => {};

try {
  const tab = await openTab({ url: "/board/canvas", id: "board", report });

  draw = run(
    await openDrawn(tab, () => {
      draw();
    }),
  );
  draw();
} catch (error) {
  const problem = sayProblem(Error.isError(error) ? error.name : "");

  report(new Error(problem, { cause: error }));
  status.textContent = problem;
  restart.hidden = false;
}
