import { isDeepStrictEqual } from "node:util";

import {
  agent,
  type Card,
  lamp,
  type Page,
  person,
  type SavedRun,
  type StreetScenario,
  Task,
  tasks,
} from "./tasks.ts";

export const picture = (page: Page) => ({
  cards: page.list(Task),
  runs: page.runs(),
  leftOut: page.leftOut(),
});

export class Wrong extends Error {
  override name = Wrong.name;
}

export function requireThat(ok: unknown, why: string): asserts ok {
  if (!ok) {
    throw new Wrong(why);
  }
}

function checkUndo(run: SavedRun, five: ReadonlySet<string>) {
  const { state } = run;
  requireThat(
    state.case === "undone" && state.by.id === person && !state.by.agent,
    "Ann did not undo the run",
  );
  requireThat(state.back === 35 && state.kept.length === 5, "expected 35 restored and five kept");
  const kept = new Set<string>();

  for (const part of state.kept) {
    requireThat(
      part.what === "field" &&
        part.why === "changed" &&
        part.field === "week" &&
        part.value === 20 &&
        part.by.id === person &&
        !part.by.agent &&
        five.has(part.node),
      "undo did not attribute a kept week to Ann",
    );
    kept.add(part.node);
  }

  requireThat(kept.size === 5, "undo listed a task twice");
}

export function judge(
  scenario: StreetScenario,
  before: ReadonlyArray<Card>,
  { cards, runs, leftOut }: ReturnType<typeof picture>,
  undone = false,
) {
  const expected = {
    approve: 0,
    decline: 0,
    demo: 40,
    people: 10,
    stop: 0,
    recovery: 1,
    lostRead: 1,
    lostChanged: 1,
  }[scenario];

  const byId = new Map(cards.map((card) => [card.id, card]));
  const five = new Set<string>();

  requireThat(
    leftOut === 0 && cards.length === before.length + Number(scenario === "recovery"),
    "wrong card count",
  );

  for (const [at, original] of before.entries()) {
    const now = byId.get(original.id);
    let week = original.week;

    if (scenario === "demo") {
      if (at < 5) {
        five.add(original.id);
        week = 20;
      } else if (!undone) {
        week = 11;
      }
    } else if (scenario === "people" && at < 12) {
      week = at === 5 ? 10 : at === 7 ? 20 : 11;
    } else if (scenario === "lostRead" || scenario === "lostChanged") {
      week = undone ? 20 : 21;
    }

    requireThat(
      now?.week === week,
      `Task ${at + 1} expected ${week}, saw ${now?.week ?? "missing"}`,
    );
    requireThat(isDeepStrictEqual(now, { ...original, week }), `Task ${at + 1} changed elsewhere`);
    byId.delete(original.id);
  }

  if (scenario === "recovery") {
    const [created] = byId.values();
    requireThat(
      created &&
        isDeepStrictEqual(created, {
          ...lamp,
          id: created.id,
          type: "task",
          parent: null,
          x: 0,
          y: 0,
          width: 180,
          height: 80,
        }),
      "expected one new lamp task",
    );
  }

  requireThat(runs.length === (scenario === "stop" ? 2 : 1), "wrong run count");

  for (const [at, run] of runs.entries()) {
    requireThat(
      run.person === person && run.agent === agent && run.name === tasks[scenario].prompt,
      "wrong run owner or task",
    );
    requireThat(run.changedObjects === expected, "wrong number of changed tasks");

    if (undone && scenario !== "demo") {
      const { state } = run;
      requireThat(
        state.case === "undone" &&
          state.back === 1 &&
          state.kept.length === 0 &&
          state.by.id === person &&
          !state.by.agent,
        "expected Ann to restore just the week",
      );
    } else if (undone) {
      checkUndo(run, five);
    } else {
      const reason = at === 0 ? "finished" : "stopped";
      requireThat(
        run.state.case === "ended" && run.state.reason === reason,
        `expected ${reason}, saw ${run.state.case}`,
      );

      if (reason === "stopped") {
        requireThat(run.state.by.id === person && !run.state.by.agent, "Ann did not stop the run");
      }
    }
  }
}
