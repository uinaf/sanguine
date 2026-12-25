import { type NodeProps, useCanvas } from "@sanguine.build/react";

import { firstWeek, lastWeek, Plan, Task } from "../plan.ts";

const weeks = Array.from({ length: lastWeek - firstWeek + 1 }, (_, at) => firstWeek + at);

export function TaskCard({ node }: NodeProps<typeof Task>) {
  const plan = useCanvas(Plan);

  return (
    <article className="card">
      <h2 title={node.title}>{node.title}</h2>
      <select
        aria-label={`Week of ${node.title}`}
        value={node.week}
        onChange={(event) => {
          plan.edit(Task.update(node, { week: Number(event.target.value) })).catch(reportError);
        }}
      >
        {weeks.map((week) => (
          <option key={week} value={week}>
            Week {week}
          </option>
        ))}
      </select>
    </article>
  );
}
