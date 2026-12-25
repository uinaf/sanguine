import type { Step } from "../search.ts";
import { serverNames } from "./state.ts";
import type {
  Fault,
  Job,
  Journal,
  Range,
  Reader,
  Server,
  ServerName,
  Slip,
  Snapshot,
  State,
} from "./state.ts";

export type Steps = ReadonlyArray<Step<State>>;

export const withServer = (state: State, name: ServerName, server: Server): State => ({
  ...state,
  servers: name === "A" ? { A: server, B: state.servers.B } : { A: state.servers.A, B: server },
});

export const withJob = (state: State, name: ServerName, job: Job | null): State => {
  const server = state.servers[name];

  return server.phase === "serving" ? withServer(state, name, { ...server, job }) : state;
};

export const withJournal = (state: State, change: Partial<Journal>): State => ({
  ...state,
  journal: { ...state.journal, ...change },
});

export const withReader = (state: State, change: Partial<Reader>): State => ({
  ...state,
  reader: { ...state.reader, ...change },
});

export const withStory = (state: State, change: Partial<State["story"]>): State => ({
  ...state,
  story: { ...state.story, ...change },
});

export const changeSnapshot = (state: State, name: number, change: Partial<Snapshot>): State =>
  withJournal(state, {
    snapshots: state.journal.snapshots.map((each) =>
      each.name === name ? { ...each, ...change } : each,
    ),
  });

export const dropSnapshots = (state: State, isDropped: (snapshot: Snapshot) => boolean): State =>
  withJournal(state, { snapshots: state.journal.snapshots.filter((each) => !isDropped(each)) });

export const changeRange = (state: State, name: number, change: Partial<Range>): State =>
  withJournal(state, {
    ranges: state.journal.ranges.map((each) =>
      each.name === name ? { ...each, ...change } : each,
    ),
  });

export const spend = (state: State, fault: Fault): State => {
  const { left } = state.story;

  return withStory(state, { left: { ...left, [fault]: left[fault] - 1 } });
};

export const slip = (state: State, name: Slip): State =>
  withStory(state, { slips: [...state.story.slips, name] });

const jobsOf = ({ servers }: State): ReadonlyArray<Job> =>
  serverNames.flatMap((name) => {
    const server = servers[name];

    return server.phase === "serving" && server.job ? [server.job] : [];
  });

/** Nobody has this name, and nobody remembers it. So it is as good as one that was never used. */
export const newNameIn = (state: State): number => {
  const { journal, checker, reader } = state;

  const used = new Set([
    ...[...journal.snapshots, ...journal.ranges, ...jobsOf(state)].map(({ name }) => name),
    ...(checker.tag === "idle" ? [] : [checker.name]),
    ...(reader.found.tag === "copy" ? [reader.found.name] : []),
  ]);

  let name = 1;

  while (used.has(name)) {
    name += 1;
  }

  return name;
};

/** Drops what nobody finishes any more, so that equal states become one. */
export const forget = (state: State): State => {
  const names = new Set(jobsOf(state).map(({ name }) => name));
  const { checker, journal } = state;

  const snapshots = journal.snapshots.filter(
    ({ tag, name }) => tag !== "being written" || names.has(name),
  );

  const ranges = journal.ranges.filter(({ isPublished, name }) => isPublished || names.has(name));

  const isLate =
    checker.tag !== "idle" &&
    !snapshots.some(({ name, tag }) => name === checker.name && tag === "stored");

  return {
    ...withJournal(state, { snapshots, ranges }),
    checker: isLate ? { tag: "idle" } : checker,
  };
};
