import type { NodeOf } from "@sanguine.build/core/define";
import { useCanvas, useHold } from "@sanguine.build/react";
import { type KeyboardEvent, type PointerEvent, useState } from "react";

import { Plan, Task } from "../plan.ts";
import { useWatchEdit } from "./problems.tsx";

type Place = { readonly x: number; readonly y: number };

type Drag = Place & {
  readonly from: Place;
  readonly pointer: number;
  readonly isDropped: boolean;
};

const keyboardStep = 10;

const keyboardMoves = new Map<string, Place>([
  ["ArrowLeft", { x: -keyboardStep, y: 0 }],
  ["ArrowRight", { x: keyboardStep, y: 0 }],
  ["ArrowUp", { x: 0, y: -keyboardStep }],
  ["ArrowDown", { x: 0, y: keyboardStep }],
]);

/** One edit for each drag or arrow key. */
export function useDrag(node: NodeOf<typeof Task>) {
  const plan = useCanvas(Plan);
  const watch = useWatchEdit();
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
    watch(
      plan.edit(Task.move(node, { x: now.x, y: now.y })).finally(() => {
        setDrag((later) => (later === dropped ? null : later));
      }),
    );
    hand.letGo();
  };

  const props = {
    tabIndex: 0,
    "aria-label": `Move ${node.title} with the arrow keys`,
    "data-dragged": drag === null ? undefined : "yes",
    "data-grabbed": isMoving ? "yes" : undefined,
    style:
      drag === null
        ? undefined
        : { transform: `translate(${drag.x - node.x}px, ${drag.y - node.y}px)` },
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0 || !event.isPrimary || isMoving) {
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

      const x = Math.round(drag.from.x + event.pageX);
      const y = Math.round(drag.from.y + event.pageY);

      if (x === node.x && y === node.y) {
        end();
      } else {
        drop({ ...drag, x, y });
      }
    },
    onPointerCancel: (event: PointerEvent<HTMLElement>) => {
      if (isMoving && event.pointerId === drag.pointer) {
        end();
      }
    },
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => {
      if (isMoving && event.pointerId === drag.pointer) {
        end();
      }
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (
        event.target !== event.currentTarget ||
        isMoving ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }

      const by = keyboardMoves.get(event.key);

      if (by === undefined) {
        return;
      }

      event.preventDefault();
      const current = plan.get(Task, node.id);

      if (current === undefined) {
        return;
      }

      hand.take();
      watch(plan.edit(Task.move(current, { x: current.x + by.x, y: current.y + by.y })));
      hand.letGo();
    },
  };

  return { props, isHeld: hand.isGranted };
}
