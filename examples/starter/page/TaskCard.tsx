import { type NodeProps, useCanvas } from "@sanguine.build/react";

import { lastWeek, Plan, Task } from "../plan.ts";
import { useTitle, useWatchEdit } from "./problems.tsx";

export function TaskCard({ node }: NodeProps<typeof Task>) {
  const plan = useCanvas(Plan);
  const watch = useWatchEdit();
  const title = useTitle(node.title, (value) => plan.edit(Task.update(node, { title: value })));

  const moveTo = (week: number) => {
    if (week >= 1 && week <= lastWeek) {
      watch(plan.edit(Task.update(node, { week })));
    }
  };

  return (
    <article className="card">
      <input
        aria-label={`Title of ${node.title}`}
        value={title.value}
        onChange={(event) => title.change(event.target.value)}
        onBlur={() => title.save()}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }

          if (event.key === "Enter") {
            title.save(true);
          } else if (event.key === "Escape") {
            title.change(null);
          }
        }}
      />
      <div className="week">
        <button
          type="button"
          aria-label={`One week earlier: ${node.title}`}
          aria-disabled={node.week <= 1}
          onClick={() => moveTo(node.week - 1)}
        >
          −
        </button>
        <span>Week {node.week}</span>
        <button
          type="button"
          aria-label={`One week later: ${node.title}`}
          aria-disabled={node.week >= lastWeek}
          onClick={() => moveTo(node.week + 1)}
        >
          +
        </button>
      </div>
    </article>
  );
}
