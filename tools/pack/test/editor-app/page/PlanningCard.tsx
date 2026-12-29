import { Place, type Point, useEditor } from "@sanguine.build/react/editor";
import { type KeyboardEvent, type PointerEvent, useRef } from "react";

export type Plan = Point & { readonly title: string; readonly notes: string };

type Props = { readonly plan: Plan; readonly onChange: (plan: Plan) => void };

const steps = new Map([
  ["ArrowLeft", { x: -10, y: 0 }],
  ["ArrowRight", { x: 10, y: 0 }],
  ["ArrowUp", { x: 0, y: -10 }],
  ["ArrowDown", { x: 0, y: 10 }],
]);

export function PlanningCard({ plan, onChange }: Props) {
  const { toCanvas } = useEditor();
  const grip = useRef<Point | null>(null);

  const pointOf = (event: PointerEvent) => toCanvas({ x: event.clientX, y: event.clientY });

  const take = (event: PointerEvent) => {
    const at = pointOf(event);

    event.currentTarget.setPointerCapture(event.pointerId);
    grip.current = { x: at.x - plan.x, y: at.y - plan.y };
  };

  const drag = (event: PointerEvent) => {
    if (grip.current !== null) {
      const at = pointOf(event);

      onChange({ ...plan, x: at.x - grip.current.x, y: at.y - grip.current.y });
    }
  };

  const letGo = () => {
    grip.current = null;
  };

  const step = (event: KeyboardEvent) => {
    const by = steps.get(event.key);

    if (by !== undefined) {
      event.preventDefault();
      onChange({ ...plan, x: plan.x + by.x, y: plan.y + by.y });
    }
  };

  return (
    <Place x={plan.x} y={plan.y}>
      <article className="card">
        <button
          type="button"
          className="grip"
          onPointerDown={take}
          onPointerMove={drag}
          onPointerUp={letGo}
          onLostPointerCapture={letGo}
          onKeyDown={step}
        >
          Move card
        </button>
        <input
          aria-label="Title"
          value={plan.title}
          onChange={({ target }) => onChange({ ...plan, title: target.value })}
        />
        <textarea
          aria-label="Notes"
          value={plan.notes}
          onChange={({ target }) => onChange({ ...plan, notes: target.value })}
        />
        <output>
          {Math.round(plan.x)}, {Math.round(plan.y)}
        </output>
      </article>
    </Place>
  );
}
