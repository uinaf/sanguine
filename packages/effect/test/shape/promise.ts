import { openCanvas } from "@sanguine.build/client/browser";

import { Plan, Task } from "./plan.ts";
import { cards, onClick, showCards, showProblem, showRuns, start, ready } from "./show.ts";

const plan = await openCanvas(Plan);
const stop = (run: number) => void plan.stop(run).then(showProblem);
const undo = (run: number) => void plan.undo(run).then(showProblem);

const draw = () => {
  showCards(plan.list(Task));
  showRuns(plan.runs(), plan.you()?.id, { stop, undo });
};

await plan.loaded;
plan.subscribe(draw);
draw();
onClick("add", () => void plan.edit(cards()));
onClick("start", start);
ready();
