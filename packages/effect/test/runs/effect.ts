import { Effect, Stream } from "effect";

import { CanvasClient } from "../../src/browser.ts";
import { mustSave, openCanvas } from "../../src/effect.ts";
import { Plan, Task } from "./plan.ts";
import { firstCards, showAnswer, showCards, showRuns, startPlanner } from "./show.ts";

const page = Effect.gen(function* () {
  const plan = yield* openCanvas(Plan);
  const fork = Effect.runForkWith(yield* Effect.context());

  const undo = (run: number) => {
    fork(plan.undo(run).pipe(Effect.map(showAnswer)));
  };

  yield* plan.loaded;
  yield* plan
    .watch((now) => now.list(Task))
    .pipe(
      Stream.runForEach((tasks) => Effect.sync(() => showCards(tasks))),
      Effect.forkScoped,
    );
  yield* plan
    .watch((now) => now.runs())
    .pipe(
      Stream.zipLatest(plan.watch((now) => now.you())),
      Stream.runForEach(([runs, you]) => Effect.sync(() => showRuns(runs, you?.id, undo))),
      Effect.forkScoped,
    );
  yield* plan.edit(firstCards).pipe(mustSave);
  yield* Effect.promise(startPlanner);
  yield* Effect.never;
}).pipe(Effect.scoped);

Effect.runFork(page.pipe(Effect.provide(CanvasClient.browser())));
