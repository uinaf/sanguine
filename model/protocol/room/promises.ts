import { authorOf, cutoffEntry, editOf, isOwner, people, serverNames } from "./state.ts";
import type { Entry, Result, Rules, State } from "./state.ts";

const promises = {
  "a saved edit is lost": (state) =>
    editsWith(state, "saved").some(
      (entry) => !state.journal.log.includes(entry) && !canStillLand(state, entry),
    ),
  "an edit is applied twice": ({ journal }) => new Set(journal.log).size !== journal.log.length,
  "a late write is stored": ({ story }) => story.slips.includes("a late write is stored"),
  "an edit is saved after the cutoff returned": ({ journal, story }) =>
    story.cutoff.tag === "returned" &&
    journal.log.slice(story.cutoff.head).some((entry) => authorOf(entry) === "Bo"),
  "a removed person gets a later entry": ({ clients, ...state }, rules) =>
    rules.cutoff === "removal" && clients.Bo.entries.length > cutoffAt(state, rules),
  "two people see two histories": ({ journal, clients: { Ann, Bo } }) =>
    !agree(Ann.entries, journal.log) ||
    !agree(Bo.entries, journal.log) ||
    !agree(Ann.entries, Bo.entries),
  "a refused edit is saved": (state) =>
    editsWith(state, "refused").some((entry) => state.journal.log.includes(entry)),
  "an edit is saved before it is stored": (state) =>
    editsWith(state, "saved").some((entry) => !state.journal.log.includes(entry)),
  "a person sees an entry before it is stored": ({ journal, clients }) =>
    people.some((person) => clients[person].entries.length > journal.log.length),
  "a batch lands on another state than it was decided on": ({ story }) =>
    story.slips.includes("a batch lands on another state than it was decided on"),
  "a client goes back": ({ story }) => story.slips.includes("a client goes back"),
  "a server changes its answer": ({ story }) => story.slips.includes("a server changes its answer"),
} satisfies Record<string, (state: State, rules: Rules) => boolean>;

export type RoomPromise = keyof typeof promises;

const checks: ReadonlyArray<readonly [string, (state: State, rules: Rules) => boolean]> =
  Object.entries(promises);

export const brokenBy = (
  state: State,
  rules: Rules,
  watched: ReadonlyArray<RoomPromise> | null,
): ReadonlyArray<string> =>
  checks.flatMap(([name, isBroken]) =>
    isWatched(name, watched) && isBroken(state, rules) ? [name] : [],
  );

const isWatched = (name: string, watched: ReadonlyArray<string> | null): boolean =>
  watched === null || watched.includes(name);

/** Every edit has its answer, both people have the whole log, and the cutoff has returned. */
export const isDone = (state: State, { edits, cutoff }: Rules): boolean => {
  const { journal, clients, story } = state;

  return (
    people.every((person) => {
      const { at, results, entries } = clients[person];

      const isCaughtUp =
        results.length === edits[person] &&
        at !== "offline" &&
        entries.join() === journal.log.join();

      return (at === "removed" || isCaughtUp) && !results.includes("open");
    }) &&
    (cutoff === "none" || story.cutoff.tag === "returned") &&
    (cutoff !== "removal" || clients.Bo.at === "removed")
  );
};

const editsWith = ({ clients }: State, result: Result): ReadonlyArray<Entry> =>
  people.flatMap((person) =>
    clients[person].results.flatMap((each, before) =>
      each === result ? [editOf(person, before + 1)] : [],
    ),
  );

const canStillLand = (state: State, entry: Entry): boolean =>
  state.journal.requests.some(
    ({ fence, entries }) => fence === state.journal.fence && entries.includes(entry),
  ) ||
  serverNames.some((name) => {
    const server = state.servers[name];

    return (
      server.phase === "serving" &&
      isOwner(state, name) &&
      server.open?.entries.includes(entry) === true
    );
  });

const cutoffAt = ({ journal, story }: Pick<State, "journal" | "story">, rules: Rules): number => {
  if (rules.cutoffIn === "log" && rules.has("a cutoff is an entry")) {
    const at = journal.log.indexOf(cutoffEntry);

    return at === -1 ? Infinity : at;
  }

  return story.cutoff.tag === "returned" ? story.cutoff.head : Infinity;
};

const agree = (one: ReadonlyArray<Entry>, other: ReadonlyArray<Entry>): boolean => {
  const length = Math.min(one.length, other.length);

  return one.slice(0, length).join() === other.slice(0, length).join();
};
