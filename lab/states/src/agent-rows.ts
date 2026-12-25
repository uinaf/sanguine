import type { AgentRun } from "@sanguine.build/react";

import { agents, demo, lab, room, type Row } from "./row.ts";
import {
  bensRemoval,
  bensWeek,
  ends,
  openRun,
  planner,
  refuses,
  servers,
  thenHears,
  undoneBy,
  undoneInPart,
} from "./script.ts";
import { RefusalReason } from "@sanguine.build/proto/v1";

const task = "Move every task one week later";
const line = (how: string): string => `Planner, for you: ${task}. ${how}`;
const noWayBack = "You cannot take an undo back. Later changes stay.";
const isOpen = line("2 of 3 cards. Not finished");
const atWork = "Planner is at work. You can edit too.";

const stop = { name: `Stop: ${task}`, then: ["Saving", isOpen, "Stopping"] };
const undo = { name: `Undo: ${task}`, then: ["Saving", isOpen, "Undoing"] };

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
    buttons: [stop, undo],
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
    "2 of 3 cards. Stopped by Planner 00:00",
    thenHears(ends(planner, "stopped")),
    agents("when the server ends, an agent cannot edit any more"),
  ),
  failed: over(
    "2 of 3 cards. Stopped by Planner 00:00",
    thenHears(ends(planner, "failed")),
    agents("an agent that fails says why, keeps what it saved"),
  ),
  undone: {
    server: thenHears(undoneBy("you")),
    says: ["Saved", line("Undone by you 00:00. 2 cards are back")],
    hears: ["Undone by you 00:00. 2 cards are back"],
    proof: agents("a person ends the run of a working agent"),
  },
  undone_by_somebody_else: {
    server: thenHears(undoneBy("Ben")),
    says: ["Saved", line("Undone by Ben 00:00. 2 cards are back")],
    hears: ["Undone by Ben 00:00. 2 cards are back"],
    proof: demo("demo.test.ts", "each person sees who asked the agent, who changed a card"),
  },
  undone_in_part: {
    server: thenHears(bensWeek, bensRemoval, undoneInPart),
    says: ["TODO"],
    proof: agents("the undo of a run that has ended keeps what a person changed later"),
  },
  stop_waits: waits("stop", "Stopping", false, lab("TODO", "TODO")),
  undo_waits: waits(
    "undo",
    "Undoing",
    false,
    demo("kill.test.ts", "an undo whose answer got lost"),
  ),
  stop_offline: waits("stop", "Not stopped yet. No connection", true, lab("TODO", "TODO")),
  undo_offline: waits("undo", "Not undone yet. No connection", true, {
    test: "packages/effect/test/both.test.ts > an undo without a connection waits, and goes out later",
  }),
  from_before_a_restore: {
    server: refuses(RefusalReason.runEnded, openRun),
    setup: { change: "stop", changesOnce: null },
    says: ["TODO"],
    proof: room("restored.test.ts", "after a restore no older run goes on"),
  },
};
