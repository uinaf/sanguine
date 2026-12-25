import {
  changeRange,
  changeSnapshot,
  dropSnapshots,
  newNameIn,
  slip,
  spend,
  withJob,
  withJournal,
  withServer,
  withStory,
} from "./change.ts";
import type { Steps } from "./change.ts";
import { findAfter, hasEveryEntryAfter } from "./log.ts";
import { checkedOf, isWhole, serverNames } from "./state.ts";
import type { Job, Rules, Server, ServerName, Serving, Snapshot, State } from "./state.ts";

export const serverSteps = (rules: Rules, state: State): Steps =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    if (server.phase === "down") {
      return claims(state, name);
    }

    const crashes =
      state.story.left.crash > 0
        ? [
            {
              name: `${name} crashes`,
              next: withServer(spend(state, "crash"), name, { phase: "down" }),
            },
          ]
        : [];

    return [...ownSteps(rules, state, name, server), ...crashes];
  });

const claims = (state: State, name: ServerName): Steps => {
  const isAlone = serverNames.every((each) => state.servers[each].phase === "down");

  if (!isAlone && state.story.left.takeover === 0) {
    return [];
  }

  const fence = state.journal.fence + 1;
  const paid = isAlone ? state : spend(state, "takeover");

  return [
    {
      name: `${name} claims`,
      next: withServer(withJournal(paid, { fence }), name, { phase: "picks a snapshot", fence }),
    },
  ];
};

const ownSteps = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: Exclude<Server, { phase: "down" }>,
): Steps => {
  const isLate = server.fence !== state.journal.fence;
  const steps = stepsOf(rules, state, name, server);
  const mayGoOn = !isLate || !rules.has("every step checks the fence");

  const allowed = steps.filter(
    ({ needs }) => !isLate || (needs === "fence" && mayGoOn) || needs === "nothing",
  );

  return isLate
    ? [
        ...allowed,
        {
          name: `${name} learns that it lost its claim`,
          next: withServer(state, name, { phase: "down" }),
        },
      ]
    : allowed;
};

interface OwnStep {
  readonly name: string;
  readonly next: State;
  readonly needs: "claim" | "fence" | "nothing";
}

type OwnSteps = ReadonlyArray<OwnStep>;

const stepsOf = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: Exclude<Server, { phase: "down" }>,
): OwnSteps => {
  if (server.phase === "picks a snapshot") {
    return [picks(rules, state, name, server.fence)];
  }

  if (server.phase === "reads the log") {
    return [readsOn(state, name, server)];
  }

  const { position, job } = server;

  const saves: OwnSteps =
    position < rules.edits
      ? [
          {
            name: `${name} saves entry ${position + 1}`,
            next: withServer(withJournal(state, { head: position + 1 }), name, {
              ...server,
              position: position + 1,
            }),
            needs: "claim",
          },
        ]
      : [];

  return [
    ...saves,
    ...(job ? goesOn(rules, state, name, job) : begins(rules, state, name, server)),
  ];
};

const picks = (rules: Rules, state: State, name: ServerName, fence: number): OwnStep => {
  const { journal, story } = state;

  const canReadAfter = (position: number): boolean =>
    rules.has("a start reads the history too")
      ? hasEveryEntryAfter(state, position)
      : position + 1 >= journal.hotFrom;

  const snapshot = journal.snapshots.findLast(
    (each) =>
      (each.tag === "checked" ||
        (each.tag === "stored" && !rules.has("a start takes only a checked snapshot"))) &&
      (isWhole(each) || !rules.has("a start passes over a damaged snapshot")) &&
      canReadAfter(each.position),
  );

  const position = snapshot?.position ?? 0;
  const next: Server = { phase: "reads the log", fence, position };

  if (snapshot) {
    const picked = withServer(state, name, next);
    const isGood = isWhole(snapshot) && !snapshot.isWrong;

    return {
      name: `${name} picks the snapshot at ${position}`,
      next: isGood ? picked : slip(picked, "a canvas opens with something else than its entries"),
      needs: "claim",
    };
  }

  if (canReadAfter(0)) {
    return {
      name: `${name} finds no snapshot and begins with entry 1`,
      next: withServer(state, name, next),
      needs: "claim",
    };
  }

  if (!rules.has("a canvas that lacks its first entries does not open")) {
    return {
      name: `${name} opens the canvas without its first entries`,
      next: slip(state, "a canvas opens with something else than its entries"),
      needs: "claim",
    };
  }

  const isBothDamaged = story.damagedSinceLook >= 2 && !hasEveryEntryAfter(state, 0);
  const refused = withStory(state, { isRefused: true });

  return {
    name: `${name} does not open the canvas`,
    next: isBothDamaged ? refused : slip(refused, "a canvas does not open, although it can"),
    needs: "claim",
  };
};

const readsOn = (
  state: State,
  name: ServerName,
  { fence, position }: Extract<Server, { phase: "reads the log" }>,
): OwnStep => {
  const found = findAfter(state, position);

  if (found.tag === "copy") {
    return {
      name: `${name} reads the history up to ${found.to}`,
      next: withServer(state, name, { phase: "reads the log", fence, position: found.to }),
      needs: "claim",
    };
  }

  if (found.tag === "starts later" || found.tag === "a hole") {
    return {
      name: `${name} finds that the entry ${position + 1} is gone`,
      next: withServer(state, name, { phase: "picks a snapshot", fence }),
      needs: "claim",
    };
  }

  return {
    name: `${name} opens the canvas`,
    next: withServer(state, name, {
      phase: "serving",
      fence,
      position: state.journal.head,
      job: null,
    }),
    needs: "claim",
  };
};

const begins = (rules: Rules, state: State, name: ServerName, server: Serving): OwnSteps => [
  ...takesSnapshot(state, name, server),
  ...installs(rules, state, name),
  ...finds(state, name),
  ...namesRange(rules, state, name),
  ...dropsOldest(rules, state, name),
];

const takesSnapshot = (state: State, name: ServerName, { position }: Serving): OwnSteps => {
  const { snapshots } = state.journal;
  const newest = checkedOf(state.journal).at(-1)?.position ?? 0;
  const isWaiting = snapshots.some(({ tag }) => tag === "stored");
  const wrong = snapshots.filter(({ tag }) => tag === "wrong").length;

  if (isWaiting || position <= newest || wrong >= 2) {
    return [];
  }

  const take = (from: State, isWrong: boolean): OwnStep => {
    const snapshot: Snapshot = {
      name: newNameIn(from),
      position,
      tag: "being written",
      parts: 0,
      isWrong,
      isDamaged: false,
    };

    const next = withJournal(from, { snapshots: [...snapshots, snapshot] });

    return {
      name: `${name} begins a ${isWrong ? "wrong " : ""}snapshot at ${position}`,
      next: withJob(next, name, { tag: "snapshot", name: snapshot.name }),
      needs: "fence",
    };
  };

  return [
    take(state, false),
    ...(state.story.left.wrong > 0 ? [take(spend(state, "wrong"), true)] : []),
  ];
};

const installs = (rules: Rules, state: State, name: ServerName): OwnSteps => {
  const { checker } = state;

  if (checker.tag !== "answers") {
    return [];
  }

  const idle: State = { ...state, checker: { tag: "idle" } };

  if (checker.isGood) {
    const next = changeSnapshot(idle, checker.name, { tag: "checked" });

    return [
      {
        name: `${name} hears that the snapshot is good`,
        next: dropSnapshots(next, ({ tag }) => tag === "wrong"),
        needs: "fence",
      },
    ];
  }

  return [
    {
      name: `${name} hears that the snapshot is wrong`,
      next: rules.has("two wrong snapshots in a row are enough")
        ? changeSnapshot(idle, checker.name, { tag: "wrong" })
        : dropSnapshots(idle, (each) => each.name === checker.name),
      needs: "fence",
    },
  ];
};

const finds = (state: State, name: ServerName): OwnSteps => {
  const damaged = checkedOf(state.journal).find((each) => !isWhole(each));

  return damaged
    ? [
        {
          name: `${name} finds the snapshot at ${damaged.position} damaged`,
          next: dropSnapshots(state, (each) => each.name === damaged.name),
          needs: "fence",
        },
      ]
    : [];
};

const keptBy = (rules: Rules, { journal }: State): readonly [Snapshot, Snapshot] | null => {
  const [newer, older] = checkedOf(journal).toReversed();

  if (!newer || !older) {
    return null;
  }

  const isGood =
    (isWhole(newer) && isWhole(older)) || !rules.has("both snapshots are looked at before the cut");

  return isGood ? [older, newer] : null;
};

const namesRange = (rules: Rules, state: State, name: ServerName): OwnSteps => {
  const kept = keptBy(rules, state);

  if (!kept) {
    return [];
  }

  const [older, newer] = kept;
  const { hotFrom, ranges } = state.journal;
  const below = rules.has("the log is cut below the older snapshot") ? older : newer;
  const to = below.position - 1;

  if (to < hotFrom) {
    return [];
  }

  const range = {
    name: rules.has("each copy has a new name") ? newNameIn(state) : -to,
    from: hotFrom,
    to,
    isPublished: false,
    copy: "none",
  } as const;

  const next = withJournal(withStory(state, { damagedSinceLook: 0 }), {
    ranges: [...ranges.filter((each) => each.name !== range.name), range],
  });

  return [
    {
      name: `${name} looks at both snapshots and begins to copy the entries up to ${to}`,
      next: withJob(next, name, {
        tag: "cut",
        name: range.name,
        to,
        next: rules.has("the copy is published before the cut") ? "copy" : "cut",
      }),
      needs: "fence",
    },
  ];
};

const dropsOldest = (rules: Rules, state: State, name: ServerName): OwnSteps => {
  const [oldest, newer, newest] = checkedOf(state.journal);
  const last = rules.has("a snapshot goes only when two newer ones are checked") ? newest : newer;

  return oldest && last && keptBy(rules, state)
    ? [
        {
          name: `${name} looks at both snapshots and drops the one at ${oldest.position}`,
          next: withStory(
            dropSnapshots(state, (each) => each.name === oldest.name),
            { damagedSinceLook: 0 },
          ),
          needs: "fence",
        },
      ]
    : [];
};

const goesOn = (rules: Rules, state: State, name: ServerName, job: Job): OwnSteps => {
  const steps =
    job.tag === "snapshot" ? writes(state, name, job.name) : cuts(rules, state, name, job);

  return state.story.left.lostAnswer > 0
    ? steps.flatMap((step) => [
        step,
        {
          ...step,
          name: `${step.name}. It hears no answer`,
          next: withJob(spend(step.next, "lostAnswer"), name, job),
        },
      ])
    : steps;
};

const writes = (state: State, name: ServerName, snapshotName: number): OwnSteps => {
  const snapshot = state.journal.snapshots.find((each) => each.name === snapshotName);

  if (snapshot?.tag !== "being written") {
    return [
      {
        name: `${name} finds the snapshot finished`,
        next: withJob(state, name, null),
        needs: "nothing",
      },
    ];
  }

  const { parts, position } = snapshot;

  return parts < 2
    ? [
        {
          name: `${name} writes part ${parts + 1} of the snapshot at ${position}`,
          next: changeSnapshot(state, snapshotName, { parts: parts + 1 }),
          needs: "nothing",
        },
      ]
    : [
        {
          name: `${name} publishes the snapshot at ${position}`,
          next: withJob(changeSnapshot(state, snapshotName, { tag: "stored" }), name, null),
          needs: "fence",
        },
      ];
};

const cuts = (
  rules: Rules,
  state: State,
  name: ServerName,
  job: Extract<Job, { tag: "cut" }>,
): OwnSteps => {
  const { hotFrom, ranges } = state.journal;

  if (job.next === "copy") {
    const copied = withJob(state, name, { ...job, next: "publish" });

    return [
      {
        name: `${name} copies the entries up to ${job.to}`,
        next: changeRange(copied, job.name, { copy: "whole" }),
        needs: "nothing",
      },
      ...(state.story.left.halfCopy > 0
        ? [
            {
              name: `${name} copies only half of the entries up to ${job.to}`,
              next: changeRange(spend(copied, "halfCopy"), job.name, { copy: "half" }),
              needs: "nothing",
            } as const,
          ]
        : []),
    ];
  }

  if (job.next === "publish") {
    const isRight =
      ranges.find((each) => each.name === job.name)?.copy === "whole" ||
      !rules.has("a copy is read back before it is published");

    return [
      isRight
        ? {
            name: `${name} publishes the copy of the entries up to ${job.to}`,
            next: withJob(changeRange(state, job.name, { isPublished: true }), name, {
              ...job,
              next: "cut",
            }),
            needs: "fence",
          }
        : {
            name: `${name} finds that the copy is not whole`,
            next: withJob(state, name, null),
            needs: "nothing",
          },
    ];
  }

  return [
    {
      name: `${name} cuts the entries up to ${job.to}`,
      next: withJob(withJournal(state, { hotFrom: Math.max(hotFrom, job.to + 1) }), name, null),
      needs: "fence",
    },
  ];
};
