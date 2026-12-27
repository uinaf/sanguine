import { type NodeProps, useCanvas, useHold } from "@sanguine.build/react";
import { type PointerEvent, useRef } from "react";

import { firstWeek, lastWeek, Plan, Task } from "../plan.ts";
import { useTitle, useWatchEdit } from "./problems.tsx";
import { useDrag } from "./useDrag.ts";

const weeks = Array.from({ length: lastWeek - firstWeek + 1 }, (_, at) => firstWeek + at);

const keepFromDrag = (event: PointerEvent) => {
  event.stopPropagation();
};

export function TaskCard({ node }: NodeProps<typeof Task>) {
  const plan = useCanvas(Plan);
  const hand = useHold(node);
  const drag = useDrag(node);
  const watch = useWatchEdit();
  const title = useTitle(node.title, (value) => plan.edit(Task.update(node, { title: value })));
  const entered = useRef(false);

  return (
    <article className="card" {...drag.props}>
      <input
        aria-label={`Title of ${node.title}`}
        title={node.title}
        value={title.value}
        onPointerDown={keepFromDrag}
        onFocus={hand.take}
        onBlur={() => {
          title.save(entered.current);
          entered.current = false;
          hand.letGo();
        }}
        onChange={(event) => title.change(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }

          if (event.key === "Enter") {
            entered.current = true;
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            title.change(null);
          }
        }}
      />
      <div>
        <select
          aria-label={`Week of ${node.title}`}
          value={node.week}
          onPointerDown={keepFromDrag}
          onChange={(event) => {
            watch(plan.edit(Task.update(node, { week: Number(event.target.value) })));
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
