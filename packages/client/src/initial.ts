import type { Work } from "./client.ts";

export const initialId = (index: number) => `initial-${index}`;

/** The device stores the changes themselves, including these reserved ids (E2). */
export function isInitial(work: Work): boolean {
  return (
    work.kind === "changes" &&
    work.run === undefined &&
    work.changes.length > 0 &&
    work.changes.every(
      ({ kind }, index) => kind.case === "create" && kind.value.objectId === initialId(index),
    )
  );
}
