import type { SaveState } from "@sanguine.build/client/browser";

import { runStates, agentStates } from "./agent-rows.ts";
import { demo, lab, type Proof, room, type Row } from "./row.ts";
import { servers } from "./script.ts";
import { closedTabs, unsaved } from "./work-rows.ts";

type Why = NonNullable<SaveState["why"]>;

type BeforeItOpens =
  | "opening"
  | "cannot_load"
  | "keeps_nothing"
  | "did_not_open"
  | Extract<Why, "offline" | "page_too_old" | "too_many_people" | "no_pass" | "no_access">;

const kill = demo("kill.test.ts", "a kill loses nothing of Ann");
const mark = demo("demo.test.ts", "the main demo gets exactly as far");
const tooManyPeople = room("window.test.ts", "the 513th person hears that the canvas is full");
const tooOld = lab("versions.test.ts", "a page that is too old says so, stops trying");

const scriptedPass: Proof = { gap: "This page scripts the pass state without a live room." };

const cannotLoad =
  "This page cannot show the canvas right now. A saved change stops it. It tries again by itself.";

const planted = { gap: "Only the page has a planted stop at a saved change." };

const blocked =
  'Not saved: week 20 for "Choose the date". This device could not keep the change. Send it again before you close the page. This change is only on this page. It is lost if you close or reload the page.';

const blockedTarget = 'week 20 for "Choose the date"';

const beforeItOpens: Record<BeforeItOpens, Row> = {
  cannot_load: { server: servers.firstCard, says: [cannotLoad], proof: planted },
  opening: {
    server: servers.slow,
    says: ["Opening the canvas"],
    hears: [],
    proof: lab("browser.test.ts", "a page says that the canvas is loading until it has loaded"),
  },
  offline: {
    server: servers.never,
    says: ["No connection. The canvas opens as soon as there is one."],
    proof: lab("leave.test.ts", "who comes back without a server sees the unsent work at once"),
  },
  too_many_people: {
    server: servers.full,
    says: ["Too many people are on this canvas. It opens as soon as somebody leaves."],
    proof: tooManyPeople,
  },
  page_too_old: {
    server: servers.newer,
    says: ["This page is too old for its server. Load it again."],
    proof: tooOld,
  },
  no_pass: {
    server: servers.cards,
    setup: { passes: "never" },
    says: ["This page cannot check who you are right now. The canvas opens as soon as it can."],
    proof: scriptedPass,
  },
  no_access: {
    server: servers.cards,
    setup: { passes: "no access" },
    says: ["You have no access to this canvas."],
    proof: scriptedPass,
  },
  keeps_nothing: {
    server: servers.cards,
    setup: { device: "refuses" },
    says: [
      "This browser does not let the page keep your work, for example in a private window. So the canvas does not open.",
    ],
    proof: lab("browser.test.ts", "a tab without storage says so"),
  },
  did_not_open: {
    server: servers.cards,
    setup: { isWithoutCore: "yes" },
    says: ["The canvas did not open. Load the page again."],
    proof: { gap: "No test loads the page of a real server without its core.wasm." },
  },
};

type Canvas =
  | "empty"
  | "with_cards"
  | "card_moves"
  | "in_hand"
  | "in_hand_without_answer"
  | "left_out"
  | "older"
  | "unreadable";

const canvas: Record<Canvas, Row> = {
  empty: {
    server: servers.empty,
    says: ["Saved", "No cards yet."],
    hears: [],
    buttons: [{ name: "Add 40 cards", then: ["Saving"] }],
    proof: mark,
  },
  with_cards: { server: servers.cards, says: ["Saved"], hears: [], proof: mark },
  card_moves: {
    ...{ server: servers.moves, says: ["Saved"], hears: [] },
    proof: { gap: "No test of a room looks at the order of the Tab key." },
  },
  in_hand: {
    server: servers.holds,
    setup: { hand: "title" },
    says: ["Saved", "Agents wait"],
    hears: [],
    proof: demo("holds.test.ts", "an agent waits for a card that Ann types in"),
  },
  in_hand_without_answer: {
    server: servers.cards,
    setup: { hand: "title" },
    says: ["Saved"],
    hears: [],
    proof: { gap: "No test fills a real room with holds in a browser." },
  },
  left_out: {
    server: servers.stranger,
    says: ["Saved", "Saved cards that do not fit plan.ts, so they are not shown: 1"],
    hears: [],
    proof: {
      test: "packages/effect/test/both.test.ts > reads what was saved, in pixels, and counts what does not fit",
    },
  },
  older: {
    server: servers.older,
    says: [
      "You see an older state of this canvas. Newer changes are saved, but cannot be shown right now. New changes wait",
    ],
    hears: [],
    proof: room("read-only.test.ts", "a stored entry that stops the core leaves the canvas"),
  },
  unreadable: {
    server: servers.cards,
    setup: { closedTab: "unreadable" },
    says: [
      "Saved",
      "A closed tab has changes that this page cannot read. They stay on this device.",
    ],
    hears: [],
    proof: lab("versions.test.ts", "a page says that it cannot read what a closed tab left"),
  },
};

const saveStates: Record<Exclude<SaveState["state"], "saved">, Row> = {
  saving: {
    server: servers.cards,
    setup: { change: "move", changesOnce: null },
    says: ["Saving"],
    proof: kill,
  },
  on_this_device: {
    server: servers.leaves,
    setup: { change: "move", changesOnce: "offline" },
    says: ["Kept on this device. No connection"],
    proof: kill,
  },
};

const whys: Record<Why, Row> = {
  cannot_load: {
    server: servers.stopsAfterEdit,
    setup: { change: "move", changesOnce: null },
    says: [`${cannotLoad} Your changes wait on this device.`],
    proof: planted,
  },
  offline: { server: servers.leaves, says: ["No connection"], proof: kill },
  loading: {
    server: servers.thenSlow,
    says: ["Loading the newest changes"],
    proof: lab("browser.test.ts", "a page says that the canvas is loading until it has loaded"),
  },
  paused: unsaved.crashed,
  page_too_old: {
    server: servers.thenNewer,
    says: ["This page is too old. Reload it"],
    proof: tooOld,
  },
  too_many_people: {
    server: servers.thenFull,
    says: ["Too many people are here. This page opens when somebody leaves"],
    proof: tooManyPeople,
  },
  no_pass: {
    server: servers.leaves,
    setup: { passes: "once" },
    says: ["This page cannot check who you are right now. It tries again"],
    proof: scriptedPass,
  },
  no_access: {
    server: servers.leaves,
    setup: { passes: "once, then no access" },
    says: ["You no longer have access to this canvas"],
    proof: scriptedPass,
  },
  view_only: {
    server: servers.onlyShows,
    says: ["You may only look at this canvas"],
    proof: scriptedPass,
  },
  too_many_unsaved: {
    server: servers.cards,
    setup: { change: "flood", changesOnce: null },
    says: ["Saving. Too many changes are not saved yet"],
    proof: { gap: "Only tests of the client fill the list, with a scripted server of their own." },
  },
  too_fast: {
    server: servers.owes,
    setup: { change: "move", changesOnce: null },
    says: ["Saving. You write faster than this canvas can save. Your changes wait"],
    proof: room("debts.test.ts", "a page that waits hears so, keeps its connection"),
  },
  server_quiet: {
    server: servers.quiet,
    setup: { change: "move", changesOnce: null },
    says: ["Saving. This canvas cannot save right now. Your changes wait"],
    proof: { gap: "No room gives this reason yet." },
  },
  read_only: {
    server: servers.readOnly,
    setup: { change: "move", changesOnce: "read_only" },
    says: ["Saving. This canvas can only be read right now. Your changes wait"],
    proof: room("read-only.test.ts", "a page that has more than the server can read stays"),
  },
  storage_full: {
    server: servers.noSpace,
    setup: { change: "move", changesOnce: null },
    says: [
      "Saving. The server has no space left. Your changes are kept on this device and are saved when there is space",
    ],
    proof: demo("full.disk.test.ts", "a page says that the server has no space, stays connected"),
  },
  needs_snapshot: {
    server: servers.noSnapshot,
    setup: { change: "move", changesOnce: null },
    says: [
      "Saving. The server must first save a copy of this canvas. Your changes are kept on this device and are saved after that",
    ],
    proof: room(
      "length.test.ts",
      "a canvas at its limit takes no edit before the next checked snapshot",
    ),
  },
  device_full: {
    server: servers.cards,
    setup: { device: "full", change: "move", changesOnce: null },
    says: ["Kept on this device. This browser has no room left for your changes"],
    proof: lab("leave.test.ts", "in Chromium, a really full disk refuses one edit"),
  },
  device_blocked: {
    server: servers.cards,
    setup: { device: "blocked", change: "move", changesOnce: null },
    says: [blocked, "Another tab of this page holds up this browser. Close it, or open it again"],
    buttons: [
      {
        name: `Send again: ${blockedTarget}`,
        then: [
          blocked,
          "Another tab of this page holds up this browser. Close it, or open it again",
        ],
      },
      {
        name: `Drop it: ${blockedTarget}`,
        then: ["Another tab of this page holds up this browser. Close it, or open it again"],
      },
    ],
    proof: demo("device.test.ts", "a tab beside one that is frozen shows everything"),
  },
};

const groups = {
  "Before the canvas is there": beforeItOpens,
  "The canvas": canvas,
  "What is saved": saveStates,
  "Why nothing can be saved now": whys,
  "Work that was not saved": unsaved,
  "Work of a closed tab": closedTabs,
  "Agents that can be asked": agentStates,
  "Runs of agents": runStates,
};

const prefixes = {
  "Before the canvas is there": "before",
  "The canvas": "canvas",
  "What is saved": "state",
  "Why nothing can be saved now": "why",
  "Work that was not saved": "unsaved",
  "Work of a closed tab": "closed",
  "Agents that can be asked": "agent",
  "Runs of agents": "run",
} satisfies Record<keyof typeof groups, string>;

type Rows = Readonly<Record<string, Row>>;

export type State = Row & { readonly name: string; readonly group: string };

export const states: ReadonlyArray<State> = Object.entries<Rows>(groups).flatMap(([group, rows]) =>
  Object.entries(rows).map(([name, row]) => ({
    ...{ ...row, group },
    name: `${new Map(Object.entries(prefixes)).get(group)}-${name}`,
  })),
);
