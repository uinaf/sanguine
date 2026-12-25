import type { Run, WriteResult } from "@sanguine.build/client/inside";
import { type NodeOf } from "@sanguine.build/core/define";
import { type Plan, Task } from "./plan.ts";

const find = (id: string): HTMLElement => document.querySelector<HTMLElement>(`#${id}`)!;

export function showRuns(
  runs: ReadonlyArray<Run<typeof Plan>>,
  you: string | undefined,
  { stop, undo }: { stop: (run: number) => void; undo: (run: number) => void },
): void {
  find("runs").replaceChildren(
    ...runs.map(({ number, agent, person, name, state, canStop, canUndo }) => {
      const line = document.createElement("li");
      const [end, back] = [document.createElement("button"), document.createElement("button")];

      end.textContent = "Stop";
      end.disabled = !canStop;
      end.onclick = () => stop(number);
      back.textContent = "Undo";
      back.disabled = !canUndo;
      back.onclick = () => undo(number);
      line.append(`${agent}, for ${person === you ? "you" : person}: ${name} `, end, back);

      if (state.case === "undone") {
        line.append(` Undone. ${state.kept.length} later changes stay`);
      }

      return line;
    }),
  );
}

export const showProblem = (answer: WriteResult): void => {
  find("problem").textContent = answer.status === "saved" ? "" : `${answer.message} ${answer.next}`;
};

export const showCards = (tasks: ReadonlyArray<NodeOf<typeof Task>>): void => {
  find("cards").textContent = tasks.map(({ title, week }) => `${title}:${week}`).toSorted().join(" ");
};

export const cards = () =>
  ["a", "b", "c"].map((title) => Task.create({ title, week: 10 })) as unknown as readonly [ReturnType<typeof Task.create>];

export const onClick = (id: string, act: () => void): void => {
  find(id).onclick = act;
};

export const ready = (): void => {
  document.title = "ready";
};

export const start = () => void fetch("/sanguine/agents/Planner", { method: "POST" });
