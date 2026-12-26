import type { NodeOf } from "@sanguine.build/core/define";
import { useCanvas, useHold } from "@sanguine.build/react";
import { type PointerEvent, useState } from "react";

import { Plan, Task } from "../plan.ts";

type Place = { readonly x: number; readonly y: number };

type Drag = Place & {
  readonly from: Place;
  readonly pointer: number;
  readonly isDropped: boolean;
};

/** Moves a card with the mouse. The canvas gets one edit, at the end. */
export function useDrag(node: NodeOf<typeof Task>) {
  const plan = useCanvas(Plan);
  const hand = useHold(node);
  const [drag, setDrag] = useState<Drag | null>(null);
  const isMoving = drag !== null && !drag.isDropped;

  const end = (): void => {
    setDrag(null);
    hand.letGo();
  };

  const drop = (now: Drag): void => {
    const dropped = { ...now, isDropped: true };

    setDrag(dropped);
    plan
      .edit(Task.move(node, { x: now.x, y: now.y }))
      .catch(reportError)
      .finally(() => {
        setDrag((later) => (later === dropped ? null : later));
      });
    hand.letGo();
  };

  const props = {
    style:
      drag === null
        ? undefined
        : { transform: `translate(${drag.x - node.x}px, ${drag.y - node.y}px)` },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary) {
        return;
      }

      const { x, y } = node;

      event.currentTarget.setPointerCapture(event.pointerId);
      hand.take();
      setDrag({
        ...{ x, y, pointer: event.pointerId, isDropped: false },
        from: { x: x - event.pageX, y: y - event.pageY },
      });
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      if (isMoving && event.pointerId === drag.pointer) {
        const x = Math.round(drag.from.x + event.pageX);
        const y = Math.round(drag.from.y + event.pageY);

        setDrag({ ...drag, x, y });
      }
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => {
      if (!isMoving || event.pointerId !== drag.pointer) {
        return;
      }

      if (drag.x === node.x && drag.y === node.y) {
        end();
      } else {
        drop(drag);
      }
    },
    onPointerCancel: () => {
      if (isMoving) {
        end();
      }
    },
  };

  return { props, isHeld: hand.isGranted };
}
