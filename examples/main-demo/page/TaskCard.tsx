import { type NodeProps, useCanvas, useHold } from "@sanguine.build/react";
import { type PointerEvent, useState } from "react";

import { firstWeek, lastWeek, Plan, Task } from "../plan.ts";
import { useDrag } from "./useDrag.ts";

const weeks = Array.from({ length: lastWeek - firstWeek + 1 }, (_, at) => firstWeek + at);

const keepFromDrag = (event: PointerEvent) => {
  event.stopPropagation();
};

export function TaskCard({ node }: NodeProps<typeof Task>) {
  const plan = useCanvas(Plan);
  const hand = useHold(node);
  const drag = useDrag(node);
  const [typed, setTyped] = useState<string | null>(null);

  const leave = () => {
    const title = typed?.trim() ?? "";

    if (title !== "" && title !== node.title) {
      plan.edit(Task.update(node, { title })).catch(reportError);
    }

    setTyped(null);
    hand.letGo();
  };

  return (
    <article className="card" {...drag.props}>
      <input
        aria-label={`Title of ${node.title}`}
        title={node.title}
        value={typed ?? node.title}
        onPointerDown={keepFromDrag}
        onFocus={hand.take}
        onBlur={leave}
        onChange={(event) => {
          setTyped(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            setTyped(null);
          }
        }}
      />
      <div>
        <select
          aria-label={`Week of ${node.title}`}
          value={node.week}
          onPointerDown={keepFromDrag}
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
        {(hand.isGranted || drag.isHeld) && <p>Agents wait</p>}
      </div>
    </article>
  );
}
