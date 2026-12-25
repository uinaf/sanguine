import type { SaveState } from "@sanguine.build/client/browser";

import { type Server, servers } from "./script.ts";
import type { Setup } from "./shape.ts";

/**
 * Which test reaches the same state with the real room, as `file > title`. A `gap` says why there is
 * none, so that nobody takes the word of the script for the word of a room.
 */
export type Proof = { readonly test: string } | { readonly gap: string };

export type Row = {
  readonly server: Server;
  readonly setup?: Setup;
  /** All words of the page that say how it is, in their order. */
  readonly says: ReadonlyArray<string>;
  /** The buttons that somebody can press. */
  readonly buttons?: ReadonlyArray<string>;
  /** A known fault (#398). The test fails when the focus stays, so that this line goes with it. */
  readonly losesFocusAfter?: ReadonlyArray<string>;
  readonly proof: Proof;
};

type Why = NonNullable<SaveState["why"]>;

type BeforeItOpens =
  | "opening"
  | "keeps_nothing"
  | "did_not_open"
  | Extract<Why, "offline" | "page_too_old" | "too_many_people" | "no_pass" | "no_access">;

const kill = { test: "examples/main-demo/test/kill.test.ts > a kill loses nothing of Ann" };
const demo = { test: "examples/main-demo/test/demo.test.ts > the main demo gets exactly as far" };
const lab = (file: string, title: string): Proof => ({ test: `lab/test/${file} > ${title}` });

const room = (file: string, title: string): Proof => ({
  test: `packages/room/test/${file} > ${title}`,
});

const tooManyPeople = room("window.test.ts", "the 513th person hears that the canvas is full");
const tooOld = lab("versions.test.ts", "a page that is too old says so, stops trying");

const noRoomAsks: Proof = { gap: "No room asks for a pass yet." };

const beforeItOpens: Record<BeforeItOpens, Row> = {
  opening: {
    server: servers.slow,
    says: ["Opening the canvas"],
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
    proof: noRoomAsks,
  },
  no_access: {
    server: servers.cards,
    setup: { passes: "no access" },
    says: ["You have no access to this canvas."],
    proof: noRoomAsks,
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

type Canvas = "empty" | "with_cards" | "left_out" | "unreadable";

const canvas: Record<Canvas, Row> = {
  empty: {
    server: servers.empty,
    says: ["Saved", "No cards yet."],
    buttons: ["Add 40 cards"],
    proof: demo,
  },
  with_cards: { server: servers.cards, says: ["Saved"], proof: demo },
  left_out: {
    server: servers.stranger,
    says: ["Saved", "Saved cards that do not fit plan.ts, so they are not shown: 1"],
    proof: {
      test: "packages/effect/test/both.test.ts > reads what was saved, in pixels, and counts what does not fit",
    },
  },
  unreadable: {
    server: servers.cards,
    setup: { device: "unreadable" },
    says: [
      "Saved",
      "A closed tab has changes that this page cannot read. They stay on this device.",
    ],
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
  offline: { server: servers.leaves, says: ["No connection"], proof: kill },
  loading: {
    server: servers.thenSlow,
    says: ["Loading the newest changes"],
    proof: lab("browser.test.ts", "a page says that the canvas is loading until it has loaded"),
  },
  paused: {
    server: servers.traps,
    setup: { change: "move", changesOnce: null },
    says: [
      "Not saved: week 20. The server stopped on this change. Drop it, and tell the people who run the server.",
      "Some changes wait for a minute",
    ],
    buttons: ["Drop it"],
    losesFocusAfter: ["Drop it"],
    proof: lab(
      "browser.test.ts",
      "a page whose edit stopped the server says that its changes wait for a minute",
    ),
  },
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
    proof: noRoomAsks,
  },
  no_access: {
    server: servers.leaves,
    setup: { passes: "once, then no access" },
    says: ["You no longer have access to this canvas"],
    proof: noRoomAsks,
  },
  view_only: {
    server: servers.onlyShows,
    says: ["You may only look at this canvas"],
    proof: noRoomAsks,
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
    setup: { change: "move", changesOnce: null },
    says: ["Saving. This canvas can only be read right now. Your changes wait"],
    proof: { gap: "No room gives this reason yet." },
  },
  device_full: {
    server: servers.cards,
    setup: { device: "full", change: "move", changesOnce: null },
    says: ["Kept on this device. This browser has no room left for your changes"],
    proof: lab("leave.test.ts", "in Chromium, a really full disk refuses one edit"),
  },
};

const groups = {
  "Before the canvas is there": beforeItOpens,
  "The canvas": canvas,
  "What is saved": saveStates,
  "Why nothing can be saved now": whys,
};

const prefixes = {
  "Before the canvas is there": "before",
  "The canvas": "canvas",
  "What is saved": "state",
  "Why nothing can be saved now": "why",
} satisfies Record<keyof typeof groups, string>;

export type State = Row & { readonly name: string; readonly group: string };

export const states: ReadonlyArray<State> = Object.entries(groups).flatMap(([group, rows]) =>
  Object.entries(rows).map(([name, row]) => ({
    ...{ ...row, group },
    name: `${new Map(Object.entries(prefixes)).get(group)}-${name}`,
  })),
);
