import { changeSnapshot, slip, spend, withJournal, withReader, withStory } from "./change.ts";
import type { Steps } from "./change.ts";
import { findAfter, hasEveryEntryAfter } from "./log.ts";
import { checkedOf, isWhole } from "./state.ts";
import type { Rules, State } from "./state.ts";

/** Reads one snapshot, replays the log from an older one, and compares. It has no claim. */
export const checkerSteps = (rules: Rules, state: State): Steps => {
  const { checker, journal, story } = state;

  if (checker.tag === "idle") {
    const snapshot = journal.snapshots.find(({ tag }) => tag === "stored");

    if (!snapshot) {
      return [];
    }

    const base = journal.snapshots.findLast(
      (each) =>
        each !== snapshot &&
        each.position <= snapshot.position &&
        isWhole(each) &&
        (each.tag === "checked" || !rules.has("a check starts from a checked snapshot")),
    );

    return base || hasEveryEntryAfter(state, 0)
      ? [
          {
            name: `the checker replays the log from ${base?.position ?? 0} to ${snapshot.position}`,
            next: {
              ...state,
              checker: {
                tag: "compares",
                name: snapshot.name,
                isBaseWrong: base?.isWrong ?? false,
              },
            },
          },
        ]
      : [];
  }

  const crashes =
    story.left.crash > 0
      ? [
          {
            name: "the checker crashes",
            next: { ...spend(state, "crash"), checker: { tag: "idle" } as const },
          },
        ]
      : [];

  if (checker.tag === "answers") {
    return crashes;
  }

  const snapshot = journal.snapshots.find(({ name }) => name === checker.name);

  const isGood =
    snapshot !== undefined && isWhole(snapshot) && snapshot.isWrong === checker.isBaseWrong;

  return [
    {
      name: `the checker finds the snapshot ${isGood ? "good" : "wrong"}`,
      next: { ...state, checker: { tag: "answers", name: checker.name, isGood } },
    },
    ...crashes,
  ];
};

/** What happens to the disk: a part is damaged, or old history has had its 90 days. */
export const diskSteps = (state: State): Steps => {
  const { journal, story } = state;
  const oldest = journal.ranges.find(({ isPublished, to }) => isPublished && to < journal.hotFrom);

  const damages =
    story.left.damage > 0
      ? journal.snapshots
          .filter((each) => isWhole(each) && ["stored", "checked"].includes(each.tag))
          .map(({ name, tag, position }) => {
            const next = changeSnapshot(spend(state, "damage"), name, { isDamaged: true });

            return {
              name: `the ${tag} snapshot at ${position} is damaged`,
              next:
                tag === "checked"
                  ? withStory(next, { damagedSinceLook: story.damagedSinceLook + 1 })
                  : next,
            };
          })
      : [];

  return oldest
    ? [
        ...damages,
        {
          name: `the history up to ${oldest.to} is old and is deleted`,
          next: withStory(
            withJournal(state, { ranges: journal.ranges.filter((each) => each !== oldest) }),
            { deletedTo: Math.max(story.deletedTo, oldest.to) },
          ),
        },
      ]
    : damages;
};

const nothingYet = { tag: "nothing yet" } as const;

export const readerSteps = (rules: Rules, state: State): Steps => {
  const { journal, reader } = state;

  if (!rules.hasReader) {
    return [];
  }

  if (reader.found.tag === "no copy") {
    const next = withReader(state, { position: journal.head, found: nothingYet });
    const isThere = reader.position + 1 >= journal.hotFrom;

    return [
      {
        name: "the reader reads the hot log",
        next: isThere ? next : slip(next, "a reader finds a hole"),
      },
    ];
  }

  if (reader.found.tag === "copy") {
    return opensCopy(rules, state, reader.found.name);
  }

  const found = findAfter(state, reader.position);

  if (found.tag === "the head") {
    return [];
  }

  if (found.tag === "copy") {
    return [
      {
        name: "the reader finds the next entries in the history",
        next: withReader(state, { found: { tag: "copy", name: found.name } }),
      },
    ];
  }

  if (found.tag === "starts later") {
    return startsLater(rules, state);
  }

  if (!rules.has("a read sees the ranges and the hot log at one moment")) {
    return [
      { name: "the reader finds no copy", next: withReader(state, { found: { tag: "no copy" } }) },
    ];
  }

  return found.tag === "hot log"
    ? [
        {
          name: "the reader reads the hot log",
          next: withReader(state, { position: journal.head }),
        },
      ]
    : [];
};

const opensCopy = (rules: Rules, state: State, name: number): Steps => {
  const range = state.journal.ranges.find((each) => each.name === name);

  if (range?.copy === "whole") {
    return [
      {
        name: `the reader reads the history up to ${range.to}`,
        next: withReader(state, { position: range.to, found: nothingYet }),
      },
    ];
  }

  const next = withReader(state, { found: nothingYet });

  return [
    {
      name: "the reader finds that the copy is gone",
      next: rules.has("a copy that is gone is read again")
        ? next
        : slip(next, "a reader finds a hole"),
    },
  ];
};

const startsLater = (rules: Rules, state: State): Steps => {
  const { journal, reader } = state;

  if (!rules.has("a reader hears where the log starts")) {
    const next = withReader(state, { position: journal.hotFrom - 1 });

    return [
      {
        name: "the reader goes on with the first entry that is there",
        next: slip(next, "a reader misses entries and does not hear of it"),
      },
    ];
  }

  const snapshot = checkedOf(journal).findLast(isWhole);

  return snapshot && snapshot.position > reader.position
    ? [
        {
          name: `the reader hears that the log starts later, and takes the snapshot at ${snapshot.position}`,
          next: withReader(state, { position: snapshot.position }),
        },
      ]
    : [];
};
