import { people } from "./state.ts";
import type { Rules, State } from "./state.ts";

const promises = {
  "a save of a removed person is stored": ({ story }) =>
    story.slips.includes("a save of a removed person is stored"),
  "a save from before a restore is stored": ({ story }) =>
    story.slips.includes("a save from before a restore is stored"),
  "what was removed or stopped before a restore saves after it": ({ story }) =>
    story.slips.includes("what was removed or stopped before a restore saves after it"),
  "a save is stored twice": ({ journal: { logs } }) => new Set(logs.page).size < logs.page.length,
  "a saved save is lost": (state) =>
    people.some((person) => state.saves[person].result === "saved" && !isStored(state, person)),
  "a save is stored, and its author hears that it is not": (state) =>
    people.some((person) => state.saves[person].result === "not saved" && isStored(state, person)),
  'a save is in the log, and its author hears "unknown"': ({ journal, saves }) =>
    people.some(
      (person) => saves[person].result === "unknown" && journal.logs.page.includes(person),
    ),
  "a removal is lost": ({ journal, story: { removal } }) =>
    removal.tag === "returned" &&
    removal.history === journal.history &&
    !journal.logs.canvas.includes("removal"),
  "a follower hears an entry twice": ({ follower: { heard } }) =>
    new Set(heard).size < heard.length,
  "a follower mixes two histories": ({ follower: { history, heard }, journal }) => {
    const log =
      history === journal.history ? journal.logs.page : (journal.replaced[history - 1] ?? []);

    return heard.some((entry, at) => log[at] !== entry);
  },
  "a follower goes back to an older history": ({ story }) =>
    story.slips.includes("a follower goes back to an older history"),
} satisfies Record<string, (state: State) => boolean>;

const isStored = ({ journal }: State, person: (typeof people)[number]): boolean =>
  journal.logs.page.includes(person) || journal.replaced.some((page) => page.includes(person));

export const brokenBy = (state: State): ReadonlyArray<string> =>
  Object.entries(promises).flatMap(([name, isBroken]) => (isBroken(state) ? [name] : []));

/** Every save has an answer, the removal has returned, and the follower has the whole log. */
export const isDone = (state: State, { saves, hasRemoval, hasFollower }: Rules): boolean => {
  const { journal, follower, story } = state;

  return (
    saves.every((person) => !["none", "open"].includes(state.saves[person].result)) &&
    (!hasRemoval || story.removal.tag === "returned") &&
    (!hasFollower || follower.position === journal.logs.page.length)
  );
};
