import { openCanvas } from "../../src/effect.ts";
import { CanvasClient } from "../../src/browser.ts";
import { Effect, Stream } from "effect";

import { Plan, Task } from "./plan.ts";
import { cards, onClick, showCards, showProblem, showRuns, start, ready } from "./show.ts";

const page = Effect.gen(function* () {
  const plan = yield* openCanvas(Plan);
  const run = Effect.runForkWith(yield* Effect.context());
  const stop = (number: number) => void run(plan.stop(number).pipe(Effect.map(showProblem)));
  const undo = (number: number) => void run(plan.undo(number).pipe(Effect.map(showProblem)));

  yield* plan.loaded;
  onClick("add", () => void run(plan.edit(cards())));
  onClick("start", start);
  ready();
  yield* Effect.all(
    [
      plan.watch((now) => now.list(Task)).pipe(Stream.runForEach((tasks) => Effect.sync(() => showCards(tasks)))),
      plan
        .watch((now) => now.runs())
        .pipe(
          Stream.zipLatest(plan.watch((now) => now.you())),
          Stream.runForEach(([runs, you]) => Effect.sync(() => showRuns(runs, you?.id, { stop, undo }))),
        ),
    ],
    { concurrency: "unbounded" },
  );
}).pipe(Effect.scoped);

Effect.runFork(page.pipe(Effect.provide(CanvasClient.browser())));
