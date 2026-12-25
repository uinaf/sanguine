import { type GenericSchema, type InferOutput, instance, parse } from "valibot";

import { Commands, Problem, Sight } from "../src/schemas.ts";

const pollMs = 400;

const find = (id: string): HTMLElement =>
  parse(instance(HTMLElement), document.querySelector(`#${id}`));

const facts = find("facts");
const alarm = find("alarm");
const problem = find("problem");
const list = find("commands");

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

async function look(): Promise<void> {
  try {
    showSight(await ask(Sight, "sight"));
  } catch (error) {
    fill(facts, [["Panel", `it does not answer. ${String(error)}`]]);
  }
}

async function tell(pressed: HTMLButtonElement, name: string): Promise<void> {
  pressed.disabled = true;
  setText(problem, "");

  try {
    await ask(Sight, `do/${name}`, { method: "POST" });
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
    void tell(button, name);
  });
  list.append(make("li", "", button, make("span", says)));
}

for (;;) {
  await look();
  await new Promise((resolve) => {
    setTimeout(resolve, pollMs);
  });
}
