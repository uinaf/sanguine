import { type GenericSchema, type InferOutput, instance, parse } from "valibot";

import { Commands, Film, type Frame, Problem, Replayed, Sight } from "../src/schemas.ts";

const pollMs = 400;

const find = <T extends HTMLElement>(id: string, type: new () => T): T =>
  parse(instance(type), document.querySelector(`#${id}`));

const facts = find("facts", HTMLElement);
const alarm = find("alarm", HTMLElement);
const problem = find("problem", HTMLElement);
const list = find("commands", HTMLElement);
const token = find("token", HTMLInputElement);
const moment = find("moment", HTMLInputElement);
const speed = find("speed", HTMLSelectElement);
const play = find("play", HTMLButtonElement);

function make(tag: string, text: string, ...inside: ReadonlyArray<Node>): HTMLElement {
  const made = document.createElement(tag);

  made.textContent = text;
  made.append(...inside);

  return made;
}

function setText(target: HTMLElement, text: string): void {
  if (target.textContent !== text) {
    target.textContent = text;
  }
}

function fill(target: HTMLElement, rows: ReadonlyArray<readonly [string, string]>): void {
  const shown = [...target.children].map(({ textContent }) => textContent);

  if (rows.flat().join("\n") === shown.join("\n")) {
    return;
  }

  target.replaceChildren(...rows.flatMap(([name, value]) => [make("dt", name), make("dd", value)]));
}

async function ask<T extends GenericSchema>(
  schema: T,
  path: string,
  init: RequestInit = {},
): Promise<InferOutput<T>> {
  const response = await fetch(`/panel/${path}`, init);
  const said: unknown = await response.json();

  if (!response.ok) {
    throw new Error(parse(Problem, said).problem);
  }

  return parse(schema, said);
}

function networkOf({ weather }: Sight): string {
  const { losses, delayMs, isOffline } = weather;

  const said = [
    ...(isOffline ? ["offline"] : []),
    ...(delayMs > 0 ? [`every message takes ${delayMs / 1000} s`] : []),
    ...Object.entries(losses).flatMap(([kind, left]) =>
      left > 0 ? [`loses the next ${left === 1 ? kind : `${left} ${kind}s`}`] : [],
    ),
  ];

  return said.length === 0 ? "good" : said.join(", ");
}

function showSight(sight: Sight): void {
  const { confirmed, waiting, waitingInFile, refused, inFile } = sight.facts;
  const { missing, changed, unseen } = sight.facts;

  const broken = [
    ...(missing.length > 0
      ? [`The file misses ${missing.length} saved: ${missing.join(", ")}`]
      : []),
    ...(changed.length > 0
      ? [`The file has other content for ${changed.length} saved: ${changed.join(", ")}`]
      : []),
  ];

  fill(facts, [
    ["Server", sight.server],
    ["Network", networkOf(sight)],
    ["Connected tabs", String(sight.connections)],
    [
      "Told “saved”",
      unseen === 0 ? String(confirmed) : `${confirmed}, of them compared only by number: ${unseen}`,
    ],
    ["Told “refused”", String(refused)],
    [
      "Sent, no answer yet",
      waiting === 0 ? "0" : `${waiting}, of them in the file: ${waitingInFile}`,
    ],
    ["In the database file", String(inFile)],
  ]);
  setText(
    alarm,
    broken.length === 0 ? "" : ["Broken promise: saved-stays-saved", ...broken].join(". "),
  );
}

let film: Film | undefined;
let filmId: string | null = null;
let at = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

const connections: Record<Frame["people"][number]["connection"], string> = {
  offline: "No connection",
  hello: "Connecting",
  live: "Live",
  stuck: "This page cannot show the canvas any more",
  closed: "The page is closed",
};

function showFrame(): void {
  const frame = film?.frames[at];

  if (film === undefined || frame === undefined) {
    return;
  }

  moment.value = String(at);
  setText(
    find("clock", HTMLElement),
    `${(frame.at / 1000).toFixed(3)} s, moment ${at + 1} of ${film.frames.length}. Entries in the log: ${frame.stored}`,
  );
  find("people", HTMLElement).replaceChildren(
    ...frame.people.map(({ name, connection, cards, edits }) => {
      const person = make("section", "", make("h3", name), make("div", connections[connection]));

      person.className = "person";
      person.append(
        make(
          "ul",
          "",
          ...cards.map(({ id, fields }) => make("li", `${id} (${fields.join(", ")})`)),
          ...edits.map((edit) => make("li", edit)),
        ),
      );

      return person;
    }),
  );

  const told = film.frames.slice(0, at + 1).reduce((sum, { happened }) => sum + happened.length, 0);

  for (const [index, line] of [...find("story", HTMLElement).children].entries()) {
    if (index === told - 1) {
      line.setAttribute("aria-current", "step");
    } else {
      line.removeAttribute("aria-current");
    }
  }
}

function pause(): void {
  clearTimeout(timer);
  timer = undefined;
  setText(play, "Play");
}

function goTo(next: number): void {
  at = Math.max(0, Math.min(next, (film?.frames.length ?? 1) - 1));
  showFrame();
}

function goOn(): void {
  const now = film?.frames[at];
  const next = film?.frames[at + 1];

  if (now === undefined || next === undefined) {
    pause();

    return;
  }

  timer = setTimeout(
    () => {
      goTo(at + 1);
      goOn();
    },
    (next.at - now.at) / Number(speed.value),
  );
}

function showFilm(next: Film): void {
  const { title, reasons } = next.verdict;

  film = next;
  pause();
  token.value = next.token;
  moment.max = String(next.frames.length - 1);
  setText(find("verdict", HTMLElement), title);
  fill(
    find("reason", HTMLElement),
    reasons.flatMap(({ expected, seen }) => [
      ...(expected === undefined ? [] : [["Expected", expected] as const]),
      ["Seen", seen] as const,
    ]),
  );
  find("story", HTMLElement).replaceChildren(
    ...next.frames.flatMap(({ at: when, happened }) =>
      happened.map((line) => make("li", `${(when / 1000).toFixed(3)} s: ${line}`)),
    ),
  );
  find("film", HTMLElement).hidden = false;
  goTo(0);
}

async function look(): Promise<void> {
  try {
    const sight = await ask(Sight, "sight");

    showSight(sight);

    if (sight.film !== null && sight.film !== filmId) {
      showFilm(await ask(Film, "film"));
      filmId = sight.film;
    }
  } catch (error) {
    fill(facts, [["Panel", `it does not answer. ${String(error)}`]]);
  }
}

async function tell(pressed: HTMLButtonElement, act: () => Promise<object>): Promise<void> {
  pressed.disabled = true;
  setText(problem, "");

  try {
    await act();
  } catch (error) {
    setText(problem, String(error));
  }

  pressed.disabled = false;
  await look();
}

for (const { name, label, says } of await ask(Commands, "commands")) {
  const button = document.createElement("button");

  button.textContent = label;
  button.addEventListener("click", () => {
    void tell(button, () => ask(Sight, `do/${name}`, { method: "POST" }));
  });
  list.append(make("li", "", button, make("span", says)));
}

find("load", HTMLFormElement).addEventListener("submit", (event) => {
  event.preventDefault();

  void tell(find("start", HTMLButtonElement), () =>
    ask(Replayed, "replay", { method: "POST", body: token.value }),
  );
});

find("back", HTMLButtonElement).addEventListener("click", () => {
  pause();
  goTo(at - 1);
});

find("next", HTMLButtonElement).addEventListener("click", () => {
  pause();
  goTo(at + 1);
});

moment.addEventListener("input", () => {
  pause();
  goTo(Number(moment.value));
});

play.addEventListener("click", () => {
  if (timer !== undefined) {
    pause();

    return;
  }

  if (at === (film?.frames.length ?? 1) - 1) {
    goTo(0);
  }

  setText(play, "Pause");
  goOn();
});

for (;;) {
  await look();
  await new Promise((resolve) => {
    setTimeout(resolve, pollMs);
  });
}
