import { type NodeProps, useCanvas } from "@sanguine.build/react";
import { useState } from "react";

import { lastWeek, Plan, Task } from "../plan.ts";

export function TaskCard({ node }: NodeProps<typeof Task>) {
  const plan = useCanvas(Plan);
  const [draft, setDraft] = useState<string | null>(null);

  const moveTo = (week: number) => {
    if (week >= 1 && week <= lastWeek) {
      plan.edit(Task.update(node, { week })).catch(reportError);
    }
  };

  const saveTitle = () => {
    if (draft !== null && draft !== node.title) {
      plan.edit(Task.update(node, { title: draft })).catch(reportError);
    }

    setDraft(null);
  };

  return (
    <article className="card">
      <input
        aria-label="Title"
        value={draft ?? node.title}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={saveTitle}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            saveTitle();
          }
        }}
      />
      <div className="week">
        <button
          type="button"
          aria-label="One week earlier"
          aria-disabled={node.week <= 1}
          onClick={() => moveTo(node.week - 1)}
        >
          −
        </button>
        <span>Week {node.week}</span>
        <button
          type="button"
          aria-label="One week later"
          aria-disabled={node.week >= lastWeek}
          onClick={() => moveTo(node.week + 1)}
        >
          +
        </button>
      </div>
    </article>
  );
}
