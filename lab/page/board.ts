import type { Item } from "@sanguine.build/client";
import type { Page, PagePicture } from "@sanguine.build/client/page";
import { instance, parse } from "valibot";

import { type Card, cardsIn, firstWeek, lastWeek, newCards, setWeek, weeksIn } from "../cards.ts";
import { openCanvas } from "./connect.ts";
import { openDevice } from "./device.ts";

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

const isCreation = ({ changes }: Item): boolean =>
  changes.some(({ kind }) => kind.case === "create");

const isQuestion = ({ state }: Item): boolean => ["left", "unknown", "refused"].includes(state);

function sayQuestion(item: Item, cards: ReadonlyArray<Card>): string {
  const [[id, week] = []] = weeksIn(item.changes);
  const title = cards.find((card) => card.id === id)?.title ?? id;
  const what = isCreation(item) ? "the new cards" : `week ${week} for "${title}"`;

  switch (item.state) {
    case "left":
      return `A closed tab has ${what}, and nobody saved that`;
    case "unknown":
      return `Nobody knows if ${what} was saved`;
    default:
      return `Not saved: ${what}`;
  }
}

function pauseIn({ isPaused, isClosedTabPaused }: PagePicture): string {
  return isPaused || isClosedTabPaused ? ". Some changes wait for a minute" : "";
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
    return pauseIn(picture) === "" ? "Saving" : "Not saved yet";
  }

  if (hasMore) {
    return "Checking the work of a closed tab";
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
  busy: "The planner already works for somebody.",
  failed: "The planner changed nothing. You can ask again.",
};

async function askPlanner(): Promise<keyof typeof askNotes> {
  const answer = await fetch("/board/agent", { method: "POST" });

  if (answer.status === 409) {
    return "busy";
  }

  return answer.ok && Number(await answer.text()) > 0 ? "no" : "failed";
}

function run(client: Page): () => void {
  const rows = new Map<string, ReturnType<typeof newRow>>();
  let wasLive = false;
  let asked: keyof typeof askNotes = "no";
  let askedKey: string | undefined;

  function change(changes: Parameters<Page["change"]>[0]): void {
    for (const { key } of client.picture().list.filter(({ state }) => state === "saved")) {
      client.seen(key).catch(report);
    }

    client.change(changes).catch(report);
    draw();
  }

  function drawCards(cards: ReadonlyArray<Card>, list: ReadonlyArray<Item>): void {
    const chosen = new Map(
      list
        .filter((item) => item.state === "waiting" && item.step === "keeping")
        .flatMap(({ changes }) => weeksIn(changes)),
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

  function drawPlanner(cards: ReadonlyArray<Card>, isLive: boolean): void {
    const count = cards.filter(({ isPlanned }) => isPlanned).length;

    if (count > 0) {
      asked = "no";
    }

    planner.hidden = cards.length === 0;
    ask.disabled = !isLive || asked === "waits" || count > 0;

    if (count > 0) {
      askNote.textContent = `The planner set the week of ${count} cards. You can ask again when no card has a week from the planner.`;
    } else {
      askNote.textContent = askNotes[asked];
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

  function drawQuestion(item: Item | undefined, cards: ReadonlyArray<Card>): void {
    question.hidden = item === undefined;
    questionText.textContent = item === undefined ? "" : sayQuestion(item, cards);
    answers.inert = !wasLive;

    if (item?.key === askedKey) {
      return;
    }

    askedKey = item?.key;
    answers.replaceChildren(
      ...(item === undefined
        ? []
        : [
            newButton("Try again", async () => {
              await client.change(item.changes, item.key);
            }),
            newButton("Drop it", () => client.seen(item.key)),
          ]),
    );
  }

  function draw(): void {
    const picture = client.picture();
    const { connection, isStuck, list } = picture;
    const cards = cardsIn(picture);
    const isLive = connection === "live";

    wasLive ||= isLive;
    fill.hidden = !isLive || cards.length > 0 || list.some(isCreation);
    restart.hidden = !isStuck;
    drawCards(cards, list);
    drawPlanner(cards, isLive);
    drawQuestion(list.find(isQuestion), cards);
    status.textContent = `${describe(picture, wasLive)}${pauseIn(picture)}${
      isLive || isStuck || (connection === "hello" && !wasLive) ? "" : ". No connection"
    }`;
  }

  fill.addEventListener("click", () => {
    change(newCards());
  });

  ask.addEventListener("click", () => {
    asked = "waits";
    draw();
    askPlanner()
      .catch(() => "failed" as const)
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

let problem = "The browser does not let this page keep your work";

try {
  const kept = await openDevice("sanguine board");

  problem = "This page cannot start";
  draw = run(
    await openCanvas("/board/canvas", kept, report, () => {
      requestAnimationFrame(() => {
        draw();
      });
    }),
  );
  draw();
} catch (error) {
  report(new Error(problem, { cause: error }));
  status.textContent = problem;
  restart.hidden = false;
}
