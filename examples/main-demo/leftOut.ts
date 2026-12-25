export type LeftOut = { readonly title: string; readonly code: string; readonly message: string };

/** What the planner says at its end about the cards that it could not move. */
export function tellLeftOut(all: ReadonlyArray<LeftOut>): string | undefined {
  const changed = all.flatMap(({ code, title }) => (code === "changed" ? [title] : []));

  const [count, them] =
    changed.length === 1 ? ["1 card", "it"] : [`${changed.length} cards`, "them"];

  const lines = all.flatMap(({ code, title, message }) =>
    code === "changed" ? [] : [`Did not move ${title}. ${message}`],
  );

  if (changed.length > 0) {
    lines.unshift(`Left out ${count}, because somebody changed ${them}: ${changed.join(", ")}`);
  }

  return lines.length === 0 ? undefined : lines.join("\n");
}
