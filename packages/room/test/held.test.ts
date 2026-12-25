import { type Proposal, settledIn } from "@sanguine.build/core";
import { expect, test } from "vite-plus/test";

import { asks, create, edit, set, startRun, undoRun } from "../../core/test/words.ts";
import { heldMs } from "../src/budget.ts";
import {
  becomes,
  type Damage,
  damagedCore,
  hears,
  joined,
  openWorld,
  settle,
  type Tab,
  type World,
} from "./harness.ts";

const card = edit("O1/x", "owner", [create("card")]);

const writes = (name: string, text: string, author = "ann"): Proposal =>
  edit(`${name}/x`, author, [set("card", "text", text)]);

const wrongText = ({ edit: { changes, request } }: Proposal): boolean =>
  (request?.kind.case === "startRun" && request.kind.value.name.startsWith("Мы")) ||
  changes.some(
    ({ kind }) =>
      kind.case === "setField" &&
      kind.value.field.value.kind.case === "text" &&
      kind.value.field.value.kind.value.startsWith("Мы"),
  );

const storedIn = ({ batches }: World): Array<string> =>
  batches
    .flatMap(({ entries }) => entries)
    .map((entry) => {
      const saved = settledIn(entry);

      return `${saved?.clientId}${saved?.number}`;
    });

const answersOf = ({ heard }: Tab): Array<string> =>
  heard.filter((line) => /^[A-Z]+\d+ /u.test(line));

const messagesOf = ({ problems }: World): Array<string> =>
  problems.map(({ canvas, error }) => `${canvas}: ${error.message}`);

type Server = { damage: Damage };

async function brokenWorld(
  damage: Damage,
  isWrong: (proposal: Proposal) => boolean = wrongText,
): Promise<{ here: World; server: Server }> {
  const server = { damage };

  const here = openWorld({
    openCore: () => damagedCore((each) => (isWrong(each) ? server.damage : undefined)),
  });

  const owner = await joined(here, "O", { author: "owner" });

  owner.edit(card);
  await hears(owner, "O1 saved");

  return { here, server };
}

async function together(here: World, first: () => void, ...others: Array<() => void>) {
  const stored = Promise.withResolvers<undefined>();
  const before = here.batches.length;

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  first();
  await becomes(() => here.batches.length, before + 1);

  for (const send of others) {
    send();
  }

  stored.resolve(undefined);
}

test.each([
  ["another text", "the core made an entry with other content"],
  ["unreadable", "the core cannot read it"],
] as const)("an edit that reaches the core damaged is not stored: %s", async (damage, why) => {
  const { here } = await brokenWorld(damage);
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });
  const cy = await joined(here, "C", { author: "cy" });

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => bob.edit(writes("B2", "two", "bob")),
    () => ann.edit(writes("A1", "Мы вместе")),
    () => cy.edit(writes("C1", "three", "cy")),
  );
  await hears(cy, "C1 saved");
  expect(storedIn(here), "what the journal got").toEqual(["O1", "B1", "B2", "C1"]);
  expect(answersOf(bob)).toEqual(["B1 saved", "B2 saved"]);
  expect(answersOf(ann), "what the sender hears about it").toEqual([]);
  expect(ann.connection()).toBe("open");
  expect(messagesOf(here)).toEqual([
    `canvas: "canvas" does not store edit 1 of client "A": ${why}`,
  ]);
});

test.each([
  ["the name of a start", asks("A1/x", "bot for ann", startRun("three"))],
  ["the run of an undo", asks("A1/x", "ann", undoRun(2))],
])("a request that reaches the core damaged is not stored: %s", async (_, asked) => {
  const { here } = await brokenWorld("another text", ({ edit: { clientId } }) => clientId === "A");
  const bot = await joined(here, "B", { author: "bot for ann" });

  bot.edit(asks("B1/x", "bot for ann", startRun("one")));
  bot.edit(asks("B2/x", "bot for ann", startRun("two")));
  await hears(bot, "B2 saved");

  const { id, agent } = asked.sender;

  const other = await joined(here, "A", {
    author: agent === undefined ? id : `${id} for ${agent.personId}`,
  });

  other.edit(asked);
  await becomes(() => here.problems.length, 1);
  bot.edit(edit("B3/x", "bot 2/ann", [set("card", "x", 1)]));
  await hears(bot, "B3 saved");
  expect(storedIn(here), "what the journal got").toEqual(["O1", "B1", "B2", "B3"]);
  expect(answersOf(other)).toEqual([]);
});

test("the later edits of a page wait behind its held one, and the page still hears the others", async () => {
  const { here } = await brokenWorld("another text");
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => ann.edit(writes("A1", "Мы вместе")),
    () => ann.edit(writes("A2", "later")),
    () => bob.edit(writes("B2", "two", "bob")),
  );
  await hears(bob, "B2 saved");
  ann.edit(writes("A3", "later still"));
  ann.say({ case: "ping", value: {} });
  bob.edit(writes("B3", "three", "bob"));
  await hears(ann, "entry 4 is B3");
  expect(storedIn(here), "what the journal got").toEqual(["O1", "B1", "B2", "B3"]);
  expect(answersOf(ann)).toEqual([]);
  expect(ann.heard).toContain("pong");
  expect(ann.connection()).toBe("open");
});

test("a held edit that comes again is tried again, and the operator hears of it once", async () => {
  const { here, server } = await brokenWorld("another text");
  const edits = [writes("A1", "Мы вместе"), writes("A2", "later")];
  const first = await joined(here, "A");

  for (const each of edits) {
    first.edit(each);
  }

  await becomes(() => here.problems.length, 1);

  const second = await joined(here, "A", { position: 1 });

  for (const each of edits) {
    second.edit(each);
  }

  await settle();
  expect(here.problems).toHaveLength(1);
  expect(answersOf(second)).toEqual([]);
  server.damage = undefined;

  const third = await joined(here, "A", { position: 1 });

  for (const each of edits) {
    third.edit(each);
  }

  await hears(third, "A2 saved");
  expect(storedIn(here), "in their order, each once").toEqual(["O1", "A1", "A2"]);
  expect(here.problems).toHaveLength(1);
});

test("a held edit that comes again does not split the group of the others", async () => {
  const { here } = await brokenWorld("unreadable");
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  ann.edit(writes("A1", "Мы вместе"));
  await becomes(() => here.problems.length, 1);

  const again = await joined(here, "A", { position: 1 });

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => bob.edit(writes("B2", "two", "bob")),
    () => bob.edit(writes("B3", "three", "bob")),
    () => again.edit(writes("A1", "Мы вместе")),
  );
  await hears(bob, "B3 saved");
  expect(here.batches.map(({ entries }) => entries.length)).toEqual([1, 1, 2]);
});

test("an edit that is stored is saved, also when it comes again and reaches the core damaged", async () => {
  const { here, server } = await brokenWorld(undefined);
  const ann = await joined(here, "A");

  ann.edit(writes("A1", "Мы вместе"));
  await hears(ann, "A1 saved");
  server.damage = "unreadable";

  const again = await joined(here, "A", { position: 2 });

  again.edit(writes("A1", "Мы вместе"));
  await hears(again, "A1 saved");
  expect(here.problems).toEqual([]);
});

const holdsFor = async (here: World, name: string, author: string): Promise<Tab> => {
  const tab = await joined(here, name, { author });
  const before = here.problems.length;

  tab.edit(writes(`${name}1`, "Мы вместе", author));
  await becomes(() => here.problems.length > before, true);

  return tab;
};

test("a person and two agents of theirs do not close the canvas", async () => {
  const { here } = await brokenWorld("another text");

  await holdsFor(here, "A", "ann");

  for (const [name, author] of [
    ["B", "bot for ann"],
    ["C", "cat for ann"],
  ] as const) {
    const agent = await joined(here, name, { author });
    const before = here.problems.length;

    agent.edit(asks(`${name}1/x`, author, startRun("Мы вместе")));
    await becomes(() => here.problems.length > before, true);
  }

  const bob = await joined(here, "D", { author: "bob" });

  bob.edit(writes("D1", "one", "bob"));
  await hears(bob, "D1 saved");
  expect(here.problems, "one for each edit").toHaveLength(3);
});

test("three people with a held edit close the canvas until the server starts again", async () => {
  const { here, server } = await brokenWorld("another text");

  const tabs = [
    await holdsFor(here, "A", "ann"),
    await holdsFor(here, "B", "bob"),
    await holdsFor(here, "C", "cy"),
  ];

  expect(tabs.map(({ heard }) => heard.at(-1))).toEqual(["reconnect", "reconnect", "reconnect"]);
  expect(tabs.map((tab) => answersOf(tab))).toEqual([[], [], []]);
  expect(messagesOf(here).slice(3)).toEqual([
    'canvas: 3 people have edits that this server does not store as they are, so it closes the canvas "canvas" until it starts again: edit 1 of client "A", edit 1 of client "B", edit 1 of client "C"',
  ]);
  server.damage = undefined;
  here.clock.pass(10 * heldMs);
  await settle();

  let closed = 0;

  const late = here.rooms.join("canvas", {
    sender: { id: "ann" },
    send: () => {},
    close: () => {
      closed += 1;
    },
  });

  await becomes(() => closed, 1);
  late.leave();
  expect(here.rooms.state("canvas")).toBe("closed");
  expect(messagesOf(here).slice(4), "nothing new for the operator").toEqual([]);

  const other = await joined(here, "D", { author: "dee", canvas: "another" });

  other.edit(edit("D1/x", "dee", [create("card")]));
  await hears(other, "D1 saved");
});

test("a held edit counts for a minute", async () => {
  const { here } = await brokenWorld("another text");

  await holdsFor(here, "A", "ann");
  await holdsFor(here, "B", "bob");
  here.clock.pass(heldMs);
  await settle();

  const cy = await holdsFor(here, "C", "cy");

  cy.say({ case: "ping", value: {} });
  await hears(cy, "pong");
  expect(here.rooms.state("canvas")).toBe("serving");
});
