import { openCanvas } from "@sanguine.build/client/browser";

import { Plan, Task } from "./plan.ts";
import { firstCards, showAnswer, showCards, showRuns, startPlanner } from "./show.ts";

const plan = await openCanvas(Plan);

const undo = (run: number) => {
  plan.undo(run).then(showAnswer, reportError);
};

const draw = () => {
  showCards(plan.list(Task));
  showRuns(plan.runs(), plan.you()?.id, undo);
};

await plan.loaded;

plan.subscribe(draw);

draw();

await plan.edit(firstCards);

await startPlanner();
