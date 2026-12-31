import { type Copies, openCopies } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";

export type CopiesOf = (canvas: AnyCanvas) => Copies<AnyCanvas>;

/** All agents of one process share one copy of each canvas. */
export function newCopies(): CopiesOf {
  const shared = new Map<AnyCanvas, Copies<AnyCanvas>>();

  return (canvas) => {
    const copies = shared.get(canvas) ?? openCopies(canvas);

    shared.set(canvas, copies);

    return copies;
  };
}
