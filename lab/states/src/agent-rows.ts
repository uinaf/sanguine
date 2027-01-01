import type { AgentRun } from "@sanguine.build/react";

import {
  agents,
  demo,
  isOlder,
  isOpen,
  line,
  noWayBack,
  olderButtons,
  room,
  type Row,
  stop,
  task,
  undo,
} from "./row.ts";
import {
  bensRemoval,
  bensWeek,
  ends,
  planner,
  servers,
  thenHears,
  undoneBy,
  undoneInPart,
} from "./script.ts";

const atWork = "Planner is at work. You can edit too.";

export const agentStates: Record<"ready" | "at_work" | "waits_for_you" | "offline", Row> = {
  ready: {
    ...{ server: servers.agent, says: ["Saved"], hears: [] },
    buttons: [{ name: task, then: ["Saved", "Planner still works."] }],
    proof: agents("an agent works when a person asks it, once at a time"),
  },
  at_work: {
    server: servers.agentAtWork,
    says: ["Saved", atWork, isOpen, noWayBack],
    hears: [atWork],
    buttons: [
      { ...stop, then: ["Saving", atWork, isOpen, "Stopping"] },
      { ...undo, then: ["Saving", atWork, isOpen, "Undoing"] },
    ],
    proof: agents("an agent works when a person asks it, once at a time"),
  },
  waits_for_you: {
    ...{ server: servers.agent, setup: { change: "move", changesOnce: null }, says: ["Saving"] },
    proof: { gap: "No test presses the button while a change waits." },
  },
  offline: {
    ...{ server: servers.agentThenLoses, says: ["No connection"] },
    proof: { gap: "No test looks at the button without a connection." },
  },
};

type State = AgentRun["state"];

type Ended = Extract<State, { case: "ended" }>["reason"];

type Waiting = NonNullable<AgentRun["waiting"]>;

type RunState =
  | Exclude<State["case"], "ended">
  | Ended
  | `${Waiting}_${"waits" | "offline"}`
  | "stopped_by_somebody_else"
  | "stopped_by_its_server"
  | "undone_in_part"
  | "undone_by_somebody_else"
  | "from_before_a_restore";

const onlyShort: Row["proof"] = {
  gap: "A real room answers a Stop too soon for a test to look at the page before.",
};

const onlyClient: Row["proof"] = {
  gap: "Only tests of the client stop a run without a connection.",
};

const over = (how: string, server: Row["server"], proof: Row["proof"]): Row => ({
  ...{ server, proof, hears: [how] },
  says: ["Saved", line(how), noWayBack],
  buttons: [{ ...undo, then: ["Saving", line(how), "Undoing"] }],
});

const waits = (
  change: "stop" | "undo",
  words: string,
  isOffline: boolean,
  proof: Row["proof"],
) => ({
  server: isOffline ? servers.runThenLoses : servers.run,
  setup: { change, changesOnce: isOffline ? "offline" : null },
  says: [isOffline ? "Kept on this device. No connection" : "Saving", isOpen, words],
  hears: [isOffline ? "Kept on this device. No connection" : "Saving", words],
  proof,
});

export const runStates: Record<RunState, Row> = {
  open: {
    ...{ server: servers.run, says: ["Saved", isOpen, noWayBack], hears: [] },
    buttons: [stop, undo],
    proof: agents("a person ends the run of a working agent"),
  },
  finished: over(
    "2 of 3 cards. Finished 00:00",
    thenHears(ends(planner, "finished")),
    agents("the undo of a run that has ended keeps what a person changed later"),
  ),
  stopped: over(
    "2 of 3 cards. Stopped by you 00:00",
    thenHears(ends("you", "stopped")),
    agents("a person ends the run of a working agent"),
  ),
  stopped_by_somebody_else: over(
    "2 of 3 cards. Stopped by Ben 00:00",
    thenHears(ends("Ben", "stopped")),
    demo("demo.test.ts", "each person sees who asked the agent, who changed a card"),
  ),
  stopped_by_its_server: over(
    "2 of 3 cards. Stopped before it was done 00:00",
    thenHears(ends(planner, "stopped")),
    agents("when the server ends, an agent cannot edit any more"),
  ),
  failed: over(
    "2 of 3 cards. Failed 00:00",
    thenHears(ends(planner, "failed")),
    agents("an agent that fails says why, keeps what it saved"),
  ),
  undone: {
    server: thenHears(undoneBy("you")),
    says: ["Saved", line("Undone by you 00:00. Its changes to 2 cards are undone")],
    hears: ["Undone by you 00:00. Its changes to 2 cards are undone"],
    proof: agents("a person ends the run of a working agent"),
  },
  undone_by_somebody_else: {
    server: thenHears(undoneBy("Ben")),
    says: ["Saved", line("Undone by Ben 00:00. Its changes to 2 cards are undone")],
    hears: ["Undone by Ben 00:00. Its changes to 2 cards are undone"],
    proof: demo("demo.test.ts", "each person sees who asked the agent, who changed a card"),
  },
  undone_in_part: {
    server: thenHears(bensWeek, bensRemoval, undoneInPart),
    says: [
      "Saved",
      line("Undone by you 00:00. 2 cards stay as they are:"),
      "Choose the date: deleted",
      "Find a stage: week 20, by Ben",
    ],
    hears: ["Undone by you 00:00. 2 cards stay as they are:"],
    proof: agents("the undo of a run that has ended keeps what a person changed later"),
  },
  stop_waits: waits("stop", "Stopping", false, onlyShort),
  undo_waits: waits(
    "undo",
    "Undoing",
    false,
    demo("kill.test.ts", "an undo whose answer got lost"),
  ),
  stop_offline: waits("stop", "Not stopped yet. No connection", true, onlyClient),
  undo_offline: waits("undo", "Not undone yet. No connection", true, {
    test: "packages/effect/test/both.test.ts > an undo without a connection waits, and goes out later",
  }),
  /** Nobody knows if its agent still lives, so a person can end it. A click after the restore counts. */
  from_before_a_restore: {
    ...{ server: servers.restored, says: ["Saved", isOlder, noWayBack], hears: ["No connection"] },
    buttons: olderButtons,
    proof: room("restored.test.ts", "after a restore no older run goes on"),
  },
};
