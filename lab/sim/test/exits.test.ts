import { spawnSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { array, object, parse, string } from "valibot";
import { expect, test, vi } from "vite-plus/test";

import { sayLenient } from "../src/command.ts";
import { fixed, heldStories } from "../src/fixed.ts";
import { toToken } from "../src/story.ts";
import { broken } from "../src/verdict.ts";
import { breaks, plants, sim, simIn } from "./run.ts";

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

const calmStory = toToken({
  ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 2000 },
  steps: [{ do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 }],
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

const holding = (file: string, story: keyof typeof heldStories) => [
  ...["--break", file, "--quick", "--replay", toToken(heldStories[story])],
];

const planted = (file: string) => ["--break", file, "--stories", "200", "--quick", "--partial"];

test.each([
  {
    name: "every promise is kept",
    code: 0,
    args: ["--stories", "3", "--partial"],
    says: "Stories with trouble: 0",
  },
  {
    name: "a promise is broken",
    code: 20,
    args: planted(join(breaks, "confirm-before-storing.patch")),
    says: "Broken promise saved-stays-saved: left before it was stored",
  },
  {
    name: "a new tab does not go on with the edits of a closed one",
    code: 20,
    args: [
      ...["--break", join(plants, "a-closed-tab-takes-its-edits-along.patch"), "--real"],
      ...["--stories", "1", "--quick", "--partial"],
    ],
    says: "Broken promise every-edit-ends: the page forgot an edit",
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
    name: "an agent changes a card that a person holds",
    code: 20,
    args: holding(join(breaks, "an-agent-takes-a-held-card.patch"), "stalled"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "an agent does not wait after a takeover",
    code: 20,
    args: holding(join(breaks, "an-agent-does-not-wait-after-a-takeover.patch"), "takenOver"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a server gives a canvas back as free while a page counts on a hold",
    code: 20,
    args: holding(join(breaks, "a-canvas-with-a-hold-is-given-back-as-free.patch"), "takenOver"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a page with a slow clock counts too long",
    code: 20,
    args: holding(
      join(breaks, "a-page-with-a-slow-clock-believes-too-long.patch"),
      "countedSlowly",
    ),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a hold begins while an undo is being stored",
    code: 20,
    args: holding(join(plants, "a-hold-begins-beside-an-open-undo.patch"), "grabbedMeanwhile"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a hold waits for ever",
    code: 20,
    args: holding(join(plants, "a-hold-waits-for-ever.patch"), "stalled"),
    says: "Broken promise a-hand-keeps-its-card: a hold waited too long",
  },
  {
    name: "an agent goes before a person who waits for a hold",
    code: 20,
    args: holding(join(plants, "an-agent-goes-before-a-waiting-hold.patch"), "alwaysAnAgent"),
    says: "Broken promise a-hand-keeps-its-card: a hold waited too long",
  },
  {
    name: "a hold never ends",
    code: 20,
    args: holding(join(plants, "a-hold-never-ends.patch"), "stalled"),
    says: "Broken promise every-edit-ends: refused a good edit",
  },
  {
    name: "a run whose time is over before it has played enough",
    code: 6,
    args: ["--minutes", "0.001", "--least", "3", "--stories", "5", "--partial"],
    says: "no answer, too few stories: 1 in 0.001 minutes, and it needs 3",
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

test("a lenient run never says that a promise was kept", () => {
  const { code, output } = sim("--replay", calmStory, "--lenient");

  expect(code).toBe(0);
  expect(output).toContain("Diagnosis with --lenient, no verdict.");
  expect(output).not.toContain("promise was kept");
  expect(sim("--replay", calmStory).output).toContain("Every promise was kept");
});

test("a lenient run counts a story that did not end apart from a broken promise", () => {
  const troubles = [
    broken("never ended", "edit 1 of Ann is still open"),
    { tag: "timed out", seen: "the story is not over after 100001 events" },
    { tag: "crashed", seen: "the run stopped" },
  ] as const;

  expect(sayLenient(troubles, 0)).toContain("Broken promises: 1. Unfinished stories: 2.");
});

const Found = object({
  token: string(),
  replay: string(),
  trouble: object({ tag: string(), promise: string(), what: string(), seen: string() }),
});

test("a planted lost edit is caught, made small and played again from its token", () => {
  const plant = ["--break", join(breaks, "confirm-before-storing.patch")];
  const { code, output } = sim(...plant, "--stories", "500", "--json");
  const { token, trouble, replay } = parse(Found, JSON.parse(output.split("\n")[0] ?? ""));

  expect(code).toBe(20);
  expect(trouble).toMatchObject({ tag: "broken", promise: "saved-stays-saved" });
  expect(replay).toBe(
    `node lab/sim/main.ts --break lab/guard/breaks/confirm-before-storing.patch --replay ${token}`,
  );

  const again = sim(...plant, "--replay", token);

  expect(again.code).toBe(20);
  expect(again.output).toContain(trouble.seen);

  const steps = again.output.split("\n").filter((line) => /^ {2}\d+\.\d{3} s {2}/u.test(line));

  expect(parse(array(string()), steps).length).toBeLessThanOrEqual(3);
  expect(sim("--replay", token).code).toBe(0);
}, 60_000);

test("the printed command works in the folder of the run, also with a space in a name", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine sim's "));
  const patch = join(folder, "a patch.patch");

  await copyFile(join(breaks, "confirm-before-storing.patch"), patch);

  try {
    for (const from of [folder, join(import.meta.dirname, "..")]) {
      const { code, output } = simIn(from, "--break", patch, "--stories", "200", "--quick");
      const command = /^Replay: (?<command>.*)$/mu.exec(output)?.groups?.["command"] ?? "";
      const again = spawnSync("/bin/sh", ["-c", command], { cwd: from, encoding: "utf8" });

      expect(code).toBe(20);
      expect(again.status, `${command}\n${again.stderr}`).toBe(20);
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}, 60_000);

const patchOf = (folder: string, name: string) => ["--break", join(folder, `${name}.patch`)];

const stories = (count: number) => ["--stories", String(count), "--quick"];

test.each([
  {
    name: "the judge names the promise",
    ...{
      code: 20,
      args: [...patchOf(breaks, "confirm-before-storing"), ...stories(300)],
    },
    result: {
      ...{ passed: false, promise: "saved-stays-saved" },
      expected: "a server sends only what the log holds",
      got: expect.stringMatching(/^left before it was stored: \w+ is sent entry \d+/u),
    },
  },
  {
    name: "every promise is kept",
    ...{ code: 0, args: ["--replay", calmStory] },
    result: { passed: true, promise: "saved-stays-saved" },
  },
  {
    name: "a lenient run keeps every promise",
    ...{ code: 0, args: ["--replay", calmStory, "--lenient"], result: undefined },
  },
  {
    name: "a run may miss cases",
    ...{ code: 0, args: [...stories(3), "--partial"], result: undefined },
  },
  {
    name: "the judge names another promise",
    ...{ code: 20, args: [...patchOf(breaks, "a-deleted-id-comes-back"), ...stories(300)] },
    result: undefined,
  },
  {
    name: "a case never occurred",
    ...{ code: 6, args: stories(3), result: undefined },
  },
  {
    name: "the product throws",
    ...{
      code: 3,
      args: [...patchOf(plants, "the-room-throws"), ...stories(300)],
      result: undefined,
    },
  },
])(
  "the guard gets a result only from the judge: $name",
  async ({ code, args, result }) => {
    const folder = await mkdtemp(join(tmpdir(), "sanguine-sim-"));
    const file = join(folder, "report.json");

    vi.stubEnv("GUARD_REPORT", file);

    try {
      const seen = sim("--promise", "saved-stays-saved", ...args);
      const written = await readFile(file, "utf8").catch(() => undefined);

      expect(seen.code).toBe(code);
      expect(written === undefined ? undefined : JSON.parse(written)).toEqual(result);
    } finally {
      vi.unstubAllEnvs();
      await rm(folder, { recursive: true, force: true });
    }
  },
  60_000,
);
