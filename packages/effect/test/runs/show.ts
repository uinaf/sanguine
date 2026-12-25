import type { Run, WriteResult } from "@sanguine.build/client/browser";
import type { NodeOf } from "@sanguine.build/core/define";

import { type Plan, Task } from "./plan.ts";

function find(id: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`#${id}`);

  if (element === null) {
    throw new Error(`the page has no ${id}`);
  }

  return element;
}

let shown = "";

export function showRuns(
  runs: ReadonlyArray<Run<typeof Plan>>,
  you: string | undefined,
  undo: (run: number) => void,
): void {
  const next = runs.map(({ number, agent, person, name, state, canUndo }) => {
    const stays = state.case === "undone" ? ` Undone, ${state.kept.length} stay` : "";

    return {
      ...{ number, canUndo },
      text: `${agent} for ${person === you ? "you" : person}: ${name}.${stays} `,
    };
  });

  if (JSON.stringify(next) === shown) {
    return;
  }

  shown = JSON.stringify(next);
  find("runs").replaceChildren(
    ...next.map(({ number, canUndo, text }) => {
      const line = document.createElement("li");
      const button = document.createElement("button");

      button.textContent = "Undo";
      button.disabled = !canUndo;
      button.addEventListener("click", () => {
        undo(number);
      });
      line.append(text, button);

      return line;
    }),
  );
}

export function showCards(tasks: ReadonlyArray<NodeOf<typeof Task>>): void {
  find("cards").textContent = tasks
    .map(({ title, week }) => `${title} ${week}`)
    .toSorted()
    .join(", ");
}

export const showAnswer = (answer: WriteResult): void => {
  document.title = answer.status;
};

export const firstCards = [
  Task.create({ title: "a", week: 10 }),
  Task.create({ title: "b", week: 10 }),
] as const;

export async function startPlanner(): Promise<void> {
  const { status } = await fetch("/sanguine/agents/Planner", { method: "POST" });

  document.title = `started: ${status}`;
}
