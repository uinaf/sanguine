import { changeSnapshot, slip, spend, withReader, withStory } from "./change.ts";
import type { Steps } from "./change.ts";
import { checkedOf, isAfterStart, isUsable, isWhole } from "./state.ts";
import type { Reader, Rules, State } from "./state.ts";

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
        (each.position <= snapshot.position ||
          !rules.has("a check starts from a snapshot that is not newer")) &&
        (isWhole(each) || !rules.has("a check starts from a whole snapshot")) &&
        (isAfterStart(journal, each.position) ||
          !rules.has("a check starts from a snapshot that the log still follows")) &&
        (each.tag === "checked" || !rules.has("a check starts from a checked snapshot")),
    );

    if (!base && !isAfterStart(journal, 0)) {
      return [];
    }

    const position = base?.position ?? 0;

    const next: State = {
      ...state,
      checker: {
        tag: "compares",
        name: snapshot.name,
        isBaseWrong: base ? base.isWrong || !isWhole(base) : false,
        log: journal.log.slice(0, snapshot.position),
      },
    };

    const isLost = position > snapshot.position || !isAfterStart(journal, position);

    return [
      {
        name: `the checker replays the log from ${position} to ${snapshot.position}`,
        next: isLost ? slip(next, "a check has nothing right to start from") : next,
      },
    ];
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

  const isEqual = snapshot?.isWrong === checker.isBaseWrong && snapshot.log === checker.log;
  const isDamaged = snapshot !== undefined && !isWhole(snapshot);
  const calledDamaged = isDamaged && rules.has("a damaged snapshot does not count as wrong");
  const found = calledDamaged ? "damaged" : isEqual && !isDamaged ? "good" : "wrong";

  return [
    {
      name: `the checker finds the snapshot ${found}`,
      next: { ...state, checker: { tag: "answers", name: checker.name, found } },
    },
    ...crashes,
  ];
};

/** A part of a stored snapshot is lost on the disk. */
export const diskSteps = (state: State): Steps => {
  const { journal, story } = state;

  if (story.left.damage === 0) {
    return [];
  }

  return journal.snapshots
    .filter((each) => isWhole(each) && ["stored", "checked"].includes(each.tag))
    .map(({ name, tag, position }) => {
      const next = changeSnapshot(spend(state, "damage"), name, { isDamaged: true });

      return {
        name: `the ${tag} snapshot at ${position} is damaged`,
        next:
          tag === "checked"
            ? withStory(next, { damage: { ...story.damage, count: story.damage.count + 1 } })
            : next,
      };
    });
};

const asks: Reader["next"] = { tag: "asks" };

export const readerSteps = (rules: Rules, state: State): Steps => {
  const { journal, reader } = state;

  if (!rules.hasReader) {
    return [];
  }

  if (reader.next.tag === "reads a snapshot") {
    return readsSnapshot(rules, state, reader.next.name);
  }

  if (reader.next.tag === "reads entries") {
    return [readsEntries(state)];
  }

  if (reader.history !== journal.history) {
    return [
      {
        name: "the reader hears of the restore and starts again",
        next: withReader(state, { history: journal.history, position: 0 }),
      },
    ];
  }

  if (reader.position === journal.log.length) {
    return [];
  }

  if (!isAfterStart(journal, reader.position) && rules.has("a read obeys the start of the log")) {
    return startsLater(rules, state);
  }

  return rules.has("a read sees the start of the log and the entries at one moment")
    ? [readsEntries(state)]
    : [
        {
          name: "the reader sees that the log starts early enough",
          next: withReader(state, { next: { tag: "reads entries" } }),
        },
      ];
};

const readsEntries = (state: State): Steps[number] => {
  const { journal, reader } = state;
  const next = withReader(state, { position: journal.log.length, next: asks });

  return {
    name: "the reader reads the entries up to the head",
    next: reader.position + 1 < journal.firstEntry ? slip(next, "a reader finds a hole") : next,
  };
};

const startsLater = (rules: Rules, state: State): Steps => {
  const { journal } = state;

  if (!rules.has("a reader hears where the log starts")) {
    const next = withReader(state, { position: journal.start - 1 });

    return [
      {
        name: "the reader goes on with the first entry of the log",
        next: slip(next, "a reader misses entries and does not hear of it"),
      },
    ];
  }

  const takesOld = !rules.has("a reader takes no snapshot from before the start of the log");

  const snapshot = checkedOf(journal).findLast(
    (each) => isUsable(journal, each) || (takesOld && isWhole(each)),
  );

  return snapshot
    ? [
        {
          name: `the reader hears that the log starts later, and begins to read the snapshot at ${snapshot.position}`,
          next: withReader(state, { next: { tag: "reads a snapshot", name: snapshot.name } }),
        },
      ]
    : [];
};

const readsSnapshot = (rules: Rules, state: State, name: number): Steps => {
  const snapshot = state.journal.snapshots.find((each) => each.name === name);

  if (snapshot && (isWhole(snapshot) || !rules.has("a reader passes over a damaged snapshot"))) {
    const read = withReader(state, { position: snapshot.position, next: asks });

    return [
      {
        name: `the reader has the snapshot at ${snapshot.position}`,
        next: isWhole(snapshot) ? read : slip(read, "a reader goes on from a damaged snapshot"),
      },
    ];
  }

  const next = withReader(state, { next: asks });

  return [
    snapshot || rules.has("a snapshot that goes while it is read is no damage")
      ? { name: "the reader begins again with the newest snapshot", next }
      : {
          name: "the reader misses a part of the snapshot and calls it damaged",
          next: slip(next, "a reader calls a snapshot damaged that is not"),
        },
  ];
};
