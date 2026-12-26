import type { HeldNode } from "@sanguine.build/client/canvas";

export type LeftOut = { readonly title: string; readonly code: string; readonly message: string };

/** How often the planner tries a card that somebody holds. */
export const mostTries = 3;

const usualWaitMs = 4000;

/** The longest of these holds, if nobody renews it. */
export const waitFor = (holds: ReadonlyArray<ReadonlyArray<HeldNode> | undefined>): number =>
  Math.max(
    ...holds.map((held = []) =>
      held.length === 0 ? usualWaitMs : Math.max(...held.map(({ leftMs }) => leftMs)),
    ),
  );

const reasons = [
  { code: "changed", did: "changed" },
  { code: "held", did: "held" },
];

/** What the planner says at its end about the cards that it could not move. */
export function tellLeftOut(all: ReadonlyArray<LeftOut>): string | undefined {
  const known = reasons.flatMap(({ code, did }) => {
    const titles = all.flatMap((each) => (each.code === code ? [each.title] : []));

    const [count, them] =
      titles.length === 1 ? ["1 card", "it"] : [`${titles.length} cards`, "them"];

    return titles.length === 0
      ? []
      : [`Left out ${count}, because somebody ${did} ${them}: ${titles.join(", ")}`];
  });

  const others = all.flatMap(({ code, title, message }) =>
    reasons.some((each) => each.code === code) ? [] : [`Did not move ${title}. ${message}`],
  );

  const lines = [...known, ...others];

  return lines.length === 0 ? undefined : lines.join("\n");
}
