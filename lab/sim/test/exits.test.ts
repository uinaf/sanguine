import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { fixed } from "../src/fixed.ts";
import { toToken } from "../src/story.ts";
import { breaks, plants, sim } from "./run.ts";

function storyOf(name: string): string {
  const found = fixed.find((each) => each.name === name);

  if (found === undefined) {
    throw new Error(`there is no story "${name}"`);
  }

  return toToken(found.story);
}

const doubledWelcome = toToken({
  ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 8000 },
  steps: [
    { do: "message", at: 0, tab: 1, way: "down", how: "double" },
    { do: "edit", at: 5000, tab: 1, act: "create", card: 1, id: 1 },
  ],
});

const faultsAfterTheOpening = toToken({
  ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 30_000 },
  steps: [
    { do: "still", at: 15_000, server: 1, lasts: 1000 },
    { do: "journal", at: 20_000, server: 1, how: "extend unanswered", times: 5 },
    { do: "outage", at: 22_000, server: 1, lasts: 3000 },
  ],
});

const standstillInTheOpening = toToken({
  ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 40_000 },
  steps: [{ do: "still", at: 12, server: 1, lasts: 6500 }],
});

const planted = (file: string) => ["--break", file, "--stories", "200", "--quick", "--partial"];

test.each([
  {
    name: "a promise is broken",
    code: 20,
    args: planted(join(breaks, "confirm-before-storing.patch")),
    says: "Broken promise saved-stays-saved: left before it was stored",
  },
  {
    name: "an edit passes another one of its own client that waits for the look",
    code: 20,
    args: [
      ...["--break", join(plants, "an-edit-passes-its-own-client.patch")],
      ...[
        "--replay",
        "sim1_bY_NbsIwEIRfxZrzHpwGcvCrVD0s8UKiGht5rSCEePfKoVhB7W3_ZubbO1TEw-33PWHkcIY7clAhFD4oXE9QyYtkhesIgbW0oq6t7Qha5KJwn3f4BAfxcwGB66W1drVanWZfJwQeCxzGLFwENTZXggf96r_nEN70T4I116drhBuGHWHhOOsk2ohPEku4tfY6SYTDQY4pi2GjkS86pWIqLlralvaj0XZP2uEd1nD0xkuQDXf3n1P_5-_dy-mclu3TX48f",
      ],
    ],
    says: "Broken promise every-edit-ends: refused a good edit",
  },
  {
    name: "an undo passes the edits before it, and nobody had refused them",
    code: 20,
    args: [
      ...["--break", join(plants, "an-undo-passes-the-edits-before-it.patch")],
      ...[
        "--replay",
        "sim1_hZDBbsMgEET_Zc4cADtF3V-pcqBm01qyTQSb9BD53yPbjVvZtLkh0Js3zA2ZOYDsi1ZofNeDTr7LrCD-PYOsQuZ05ZRBRqHzWeaD_-BBMuhNK3Nc7jPIaW0UsvB5erohRBA4tAIFLyCrtZ6T5-A2gEyl4BsBoY9XxtQhTXVG9S9tFvq1CB9WOF2GovkzfoGQxacpO57WOpUuiatdbfdEHLhpAz_w-nfvbzcPAQqtcA_SS6h1RXm9_bV5yJvEXn70poTXu9HWxSX58xPYbWH7h9sWNnd6_-_LEOJmcjsexzs",
      ],
    ],
    says: "Broken promise every-edit-ends: an undo went first",
  },
  {
    name: "an edit that was not saved comes back after the person dropped it",
    code: 20,
    args: [
      ...["--break", join(plants, "a-dismissed-edit-stays-on-the-device.patch")],
      ...[
        "--replay",
        "sim1_VY6xCsMwEEP_RbMHt6WLf6V0uMQXarBx8F1SSsi_F8cmkE1IekgbhNnD3QxGiglOy8IGSoMcpnBZuTQdSfQU1bpbaw1EeRa41waf4cA-KAyoVo9caTio0GZoVDikvDLqZqnubjo8LTF2-HGBNSTuj5R-AjdRFD45z2Pw3Mnnhfzkby2UPMMgKCc4287Y_b3_AQ",
      ],
    ],
    says: "Broken promise every-edit-ends: a choice was lost",
  },
  {
    name: "agents wait longer after a takeover than a hold can last",
    code: 20,
    args: [
      ...["--break", join(plants, "agents-wait-too-long-after-a-takeover.patch")],
      ...[
        "--replay",
        "sim1_hdDBTsMwDAbgd_nPPjSdxsCvgnbwWo9WZAmKvVZo2rujdFuFBIib4_hzHF9gqj34ObQ7QifxBPZyVoLLwcAtwbRMWm5xFPM1MHBom6YhmOuHgV8v6DMY5ZxAkFpZb10OixnyDIa5FAchH5fk2IM34Up3-j7GeLfhaWm9vA4OhHnQBEbKMwh9nhN4W0smSaMNauCjRFPCmyaPn_fj2lr70R-td9_nqiMEgnQORldUXFF3UWr-N75tVh5uvH3wU57-wS8_8OYPvCdI_UrdbENhf_0C",
      ],
    ],
    says: "Broken promise every-edit-ends: refused a good edit",
  },
  {
    name: "an edit of a person waits after a takeover",
    code: 20,
    args: [
      ...["--break", join(plants, "a-person-waits-after-a-takeover.patch")],
      ...[
        "--replay",
        "sim1_bc5NCoNADAXgu7z1LGacKdJcpXQRnUAFrTKTWop49-Jfu3EXwvuSNyGLRFBpfTCoue1Aml5ioFxlkDfIkkZJGVQYtJwV5LYhg5wrfWmQVYYMuk2IPQiaeIABK8hba48TK3z0bxD4-cFs9rjERo94WOLK1Zpt4lqAawWh60fBUjEt2zMc7A_7DbvLoeskrH8fzvz174vdh9PvYb7PXw",
      ],
    ],
    says: "Broken promise every-edit-ends: refused a good edit",
  },
  {
    name: "a run whose time is over after it has played enough",
    code: 0,
    args: ["--minutes", "0.001", "--least", "1", "--stories", "5", "--partial"],
    says: "1 stories from seed 1,",
  },
  {
    name: "there is no core",
    code: 2,
    args: ["--core", "nowhere.wasm"],
    says: "could not run: there is no core at nowhere.wasm",
  },
  {
    name: "another core is named",
    code: 0,
    args: ["--core", "blood/dist/core.wasm", "--stories", "1", "--partial"],
    says: "--core: the stories run on blood/dist/core.wasm, not on the core of the code",
  },
  {
    name: "a file is not a core",
    code: 2,
    args: ["--core", "package.json"],
    says: "could not run: package.json is not a core",
  },
  {
    name: "a token is damaged",
    code: 2,
    args: ["--replay", "sim1_nonsense"],
    says: "could not run: this token does not hold a story",
  },
  {
    name: "a patch does not fit",
    code: 2,
    args: ["--break", import.meta.filename],
    says: "it is not a plain change of files",
  },
  {
    name: "a patch has two places",
    code: 2,
    args: ["--break", join(breaks, "../controls/the-patch-is-shifted.patch")],
    says: "does not fit: more than one place in lab/guard/sample/sample.ts looks like its own",
  },
  {
    name: "there is no server",
    code: 2,
    args: ["--servers", "0"],
    says: "could not run: --servers needs a whole number from 1 to 2",
  },
  {
    name: "there is no story",
    code: 2,
    args: ["--stories", "0"],
    says: "could not run: --stories needs a whole number from 1 to",
  },
  {
    name: "a promise has no such name",
    code: 2,
    args: ["--promise", "all-is-well", "--stories", "1", "--partial"],
    says: 'could not run: the judge does not know the promise "all-is-well"',
  },
  {
    name: "a room gives up a client id too early, after an answer of a snapshot was lost",
    code: 3,
    args: [
      ...["--break", join(plants, "the-room-gives-up-a-client-id-too-early.patch"), "--replay"],
      storyOf("a canvas opens late because an answer is lost, and then a client id answers late"),
    ],
    says: "a client could not join, because the list of client ids gave no answer in 3 seconds",
  },
  {
    name: "a room never gives up a client id",
    code: 3,
    args: [
      ...["--break", join(plants, "the-room-waits-for-ever-for-a-client-id.patch"), "--replay"],
      storyOf(
        "two pages that come back in an outage are both sent away, and each edit is stored once",
      ),
    ],
    says: "a page waits for knows for more than 5 seconds",
  },
  {
    name: "a room never gives up a client id, after the server before it died in a long standstill",
    code: 3,
    args: [
      ...["--break", join(plants, "the-room-waits-for-ever-for-a-client-id.patch"), "--replay"],
      storyOf(
        "a server is killed while it stands still, and in the next one a client id answers late",
      ),
    ],
    says: "server 1.2: a page waits for knows for more than 5 seconds",
  },
  {
    name: "the product throws",
    code: 3,
    args: planted(join(plants, "the-room-throws.patch")),
    says: 'No verdict, crashed\n  Seen: server 1.1: the room "canvas" stopped, because a mistake in the room',
  },
  {
    name: "a server hears nothing about its claim, and the faults of the story come later",
    code: 3,
    args: [
      ...["--break", join(plants, "the-room-never-hears-its-claim.patch")],
      ...["--replay", faultsAfterTheOpening],
    ],
    says: 'No verdict, crashed\n  Seen: server 1.1: the room "canvas" does not open, because nobody answers who has the canvas "canvas"',
  },
  {
    name: "a server hears nothing about its claim, and only its first question met a standstill",
    code: 3,
    args: [
      ...["--break", join(plants, "the-room-never-hears-its-claim.patch")],
      ...["--replay", standstillInTheOpening],
    ],
    says: 'No verdict, crashed\n  Seen: server 1.1: the room "canvas" does not open, because nobody answers who has the canvas "canvas"',
  },
  {
    name: "the product throws after a message that the network doubled",
    code: 3,
    args: [
      ...["--break", join(plants, "the-client-fails-to-send.patch")],
      ...["--replay", doubledWelcome],
    ],
    says: "No verdict, crashed\n  Seen: Ann.1: an edit was not sent, because send queue crashed",
  },
  {
    name: "a lenient run that went on after a crash promises nothing",
    code: 6,
    args: [
      ...["--break", join(plants, "the-client-fails-to-send.patch"), "--lenient"],
      ...["--replay", doubledWelcome],
    ],
    says: "Diagnosis with --lenient, no verdict. Broken promises: 0. Unfinished stories: 0. Only noted: 1 forbidden calls",
  },
  {
    name: "the product never comes back",
    code: 4,
    args: [...planted(join(plants, "the-room-never-ends.patch")), "--patience", "3"],
    says: "No verdict, timed out\n  Seen: one story ran longer than 3 s",
  },
  {
    name: "the command after a timeout keeps the settings",
    code: 4,
    args: [
      ...planted(join(plants, "the-room-never-ends.patch")),
      ...["--patience", "3", "--real", "--lenient"],
    ],
    says: "the-room-never-ends.patch --real --lenient --patience 3 --replay sim1_",
  },
  {
    name: "a server does what the rules forbid",
    code: 5,
    args: planted(join(breaks, "an-older-connection-goes-on.patch")),
    says: "No verdict, misused\n  Seen: server 1.1 still talks on line",
  },
  {
    name: "a case never occurs",
    code: 6,
    args: ["--stories", "3"],
    says: "never occurred: killed at the claim",
  },
])(
  "$name: $code",
  ({ code, args, says }) => {
    const { code: seen, output } = sim(...args);

    expect(output).toContain(says);
    expect(seen).toBe(code);
  },
  60_000,
);
