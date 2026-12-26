import { type Core, type Proposal, settledIn } from "@sanguine.build/core";
import { RefusalReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  type CoreOutputKind,
  decodeCoreInput,
  decodeCoreOutput,
  encodeCoreInput,
  encodeCoreOutput,
} from "../../core/gen/core.ts";
import { asks, create, edit, newCore, set, startRun, undoRun } from "../../core/test/words.ts";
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

test("a later edit does not overtake a held one, also when its page has a new connection", async () => {
  const { here } = await brokenWorld("another text");
  const bob = await joined(here, "B", { author: "bob" });
  const first = await joined(here, "A");
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  bob.edit(writes("B1", "one", "bob"));
  await becomes(() => here.batches.length, 2);
  first.edit(writes("A1", "Мы вместе"));
  first.edit(writes("A2", "later"));

  const again = await joined(here, "A", { position: 1 });

  again.edit(writes("A1", "Мы вместе"));
  stored.resolve(undefined);
  await becomes(() => here.problems.length, 1);
  await settle();
  expect(storedIn(here), "what the journal got").toEqual(["O1", "B1"]);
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
  expect(here.clock.sleeping(), "what still runs").toEqual([]);
  expect(here.problems).toHaveLength(1);
});

test("a later edit of a page never overtakes one that the core did not get", async () => {
  const { here, server } = await brokenWorld("missing");
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => ann.edit(writes("A1", "Мы вместе")),
    () => ann.edit(writes("A2", "later")),
  );
  await becomes(() => here.problems.length, 1);
  server.damage = undefined;

  const again = await joined(here, "A", { position: 1 });

  again.edit(writes("A1", "Мы вместе"));
  again.edit(writes("A2", "later"));
  await hears(again, "A1 saved");
  await hears(again, "A2 saved");
  expect(storedIn(here)).toEqual(["O1", "B1", "A1", "A2"]);
});

test("an edit that the core missed only once is saved in its place", async () => {
  const { here, server } = await brokenWorld("missing");
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => bob.edit(writes("B2", "two", "bob")),
    () => ann.edit(writes("A1", "Мы вместе")),
    () => ann.edit(writes("A2", "later")),
  );
  here.answer(async (batch, really) => {
    server.damage = undefined;

    return really(batch);
  });
  await hears(ann, "A2 saved");
  expect(storedIn(here)).toEqual(["O1", "B1", "B2", "A1", "A2"]);
  expect(here.problems).toEqual([]);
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

test.each([
  ["three tabs of a person", ["ann", "ann", "ann"]],
  ["a person and two agents of theirs", ["ann", "bot for ann", "cat for ann"]],
] as const)("%s do not close the canvas", async (who, authors) => {
  const { here } = await brokenWorld("another text");

  for (const [index, author] of authors.entries()) {
    const name = ["A", "B", "C"][index] ?? "";

    if (author === "ann") {
      await holdsFor(here, name, author);
    } else {
      const agent = await joined(here, name, { author });
      const before = here.problems.length;

      agent.edit(asks(`${name}1/x`, author, startRun("Мы вместе")));
      await becomes(() => here.problems.length > before, true);
    }
  }

  expect(`${who}: ${here.rooms.state("canvas")}`).toBe(`${who}: serving`);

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
  expect(here.clock.sleeping(), "what still runs").toEqual([]);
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
  here.clock.pass(60_000);
  await settle();

  const cy = await holdsFor(here, "C", "cy");

  cy.say({ case: "ping", value: {} });
  await hears(cy, "pong");
  expect(here.rooms.state("canvas")).toBe("serving");
});

test("a held edit that comes again counts for a minute from then on", async () => {
  const { here } = await brokenWorld("another text");
  const ann = await holdsFor(here, "A", "ann");

  await holdsFor(here, "B", "bob");
  here.clock.pass(30_000);
  await settle();
  ann.leaves();

  const again = await joined(here, "A", { position: 1 });

  again.edit(writes("A1", "Мы вместе"));
  await settle();

  const bob = await joined(here, "B", { author: "bob", position: 1 });

  bob.edit(writes("B1", "Мы вместе", "bob"));
  await settle();
  expect(here.clock.sleeping(), "one timer for each person").toEqual([60_000, 60_000]);
  here.clock.pass(59_999);
  await settle();

  const cy = await joined(here, "C", { author: "cy" });

  cy.edit(writes("C1", "Мы вместе", "cy"));
  await hears(cy, "reconnect");
  expect(messagesOf(here).at(-1)).toContain("3 people have edits");
});

test("a held edit that is saved later does not count any more", async () => {
  const { here, server } = await brokenWorld("another text");

  await holdsFor(here, "A", "ann");
  server.damage = undefined;

  const again = await joined(here, "A", { position: 1 });

  again.edit(writes("A1", "Мы вместе"));
  await hears(again, "A1 saved");
  server.damage = "another text";
  await holdsFor(here, "B", "bob");

  const cy = await holdsFor(here, "C", "cy");

  cy.say({ case: "ping", value: {} });
  await hears(cy, "pong");
  expect(here.rooms.state("canvas")).toBe("serving");
});

test("an edit whose number arrives wrong at the core hears no answer of another edit", async () => {
  const { here, server } = await brokenWorld(undefined);
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  ann.edit(writes("A1", "one"));
  await hears(ann, "A1 saved");
  server.damage = "the number before";
  ann.edit(writes("A2", "Мы вместе"));
  bob.edit(writes("B1", "two", "bob"));
  await hears(bob, "B1 saved");
  expect(answersOf(ann)).toEqual(["A1 saved"]);
  expect(messagesOf(here)).toEqual([
    'canvas: "canvas" does not store edit 2 of client "A": the core answered another edit',
  ]);
});

type Answers = Extract<CoreOutputKind, { case: "released" }>["value"]["answers"];

async function boastfulCore(client: string): Promise<Core> {
  const core = await newCore();
  let asked: ReadonlyArray<Proposal> = [];

  const claimed = (answers: Answers): Answers => {
    const left = [...answers];

    return asked.flatMap(({ edit: { clientId, number } }) =>
      clientId === client
        ? [
            {
              ...{ clientId, editNumber: number },
              outcome: { case: "saved", value: { position: 2 } } as const,
            },
          ]
        : left.splice(0, 1),
    );
  };

  return {
    ...core,
    step: (bytes) => {
      const input = decodeCoreInput(bytes);

      if (!input.ok || !["decide", "stored"].includes(input.value.kind.case)) {
        return core.step(bytes);
      }

      let { kind } = input.value;

      if (kind.case === "decide") {
        asked = kind.value.proposals;

        const proposals = asked.filter((each) => each.edit.clientId !== client);

        kind = { case: "decide", value: { ...kind.value, proposals } };
      }

      const given = encodeCoreInput({ kind });
      const output = decodeCoreOutput(core.step(given.ok ? given.bytes : new Uint8Array()));

      if (!output.ok) {
        throw new Error("the core gave something that nobody can read");
      }

      const said = output.value.kind;

      const answered: CoreOutputKind =
        said.case === "released"
          ? { case: "released", value: { ...said.value, answers: claimed(said.value.answers) } }
          : said.case === "done"
            ? { case: "released", value: { answers: claimed([]), held: [] } }
            : said;

      const wrong = encodeCoreOutput({ kind: answered });

      return wrong.ok ? wrong.bytes : new Uint8Array();
    },
  };
}

test("nobody hears that an edit is saved when the log does not have it", async () => {
  const here = openWorld({ openCore: () => boastfulCore("A") });
  const owner = await joined(here, "O", { author: "owner" });

  owner.edit(card);
  await hears(owner, "O1 saved");

  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => ann.edit(writes("A1", "two")),
    () => bob.edit(writes("B2", "three", "bob")),
  );
  await becomes(() => here.problems.length, 1);
  await hears(bob, "B2 saved");
  expect(storedIn(here), "what the journal got").toEqual(["O1", "B1", "B2"]);
  expect(answersOf(ann)).toEqual([]);
  expect(answersOf(bob)).toEqual(["B1 saved", "B2 saved"]);
  expect(messagesOf(here)).toEqual([
    'canvas: "canvas" does not store edit 1 of client "A": the core says that it is saved, and the log does not have it',
  ]);
});

async function denyingCore(client: string): Promise<Core> {
  const core = await newCore();

  return {
    ...core,
    step: (bytes) => {
      const said = core.step(bytes);
      const output = decodeCoreOutput(said);

      if (!output.ok || output.value.kind.case !== "released") {
        return said;
      }

      const { value } = output.value.kind;

      const answers = value.answers.map((each) =>
        each.clientId === client
          ? {
              ...each,
              outcome: { case: "refused", value: { reason: RefusalReason.objectExists } } as const,
            }
          : each,
      );

      const wrong = encodeCoreOutput({ kind: { case: "released", value: { ...value, answers } } });

      return wrong.ok ? wrong.bytes : new Uint8Array();
    },
  };
}

test.each([["alone"], ["in a group"]])(
  "nobody hears that an edit is refused when it is stored: %s",
  async (how) => {
    const here = openWorld({ openCore: () => denyingCore("A") });
    const owner = await joined(here, "O", { author: "owner" });

    owner.edit(card);
    await hears(owner, "O1 saved");

    const ann = await joined(here, "A");
    const bob = await joined(here, "B", { author: "bob" });

    if (how === "alone") {
      ann.edit(writes("A1", "one"));
    } else {
      await together(
        here,
        () => bob.edit(writes("B1", "one", "bob")),
        () => ann.edit(writes("A1", "two")),
        () => bob.edit(writes("B2", "three", "bob")),
      );
      await hears(bob, "B2 saved");
    }

    await hears(ann, "A1 saved");
    expect(answersOf(ann)).toEqual(["A1 saved"]);
    expect(storedIn(here).filter((name) => name === "A1")).toEqual(["A1"]);
  },
);

test("an edit that is stored and called refused frees its place", async () => {
  const here = openWorld({ openCore: () => denyingCore("A") });
  const ann = await joined(here, "A");
  const ids = Array.from({ length: 7 }, (_, at) => `c${at}`);
  const large = ids.map((id) => set(id, "x", "x".repeat(60_000)));

  ann.edit(
    edit(
      "A1/x",
      "ann",
      ids.map((id) => create(id)),
    ),
  );
  await hears(ann, "A1 saved");

  for (let number = 2; number <= 45; number += 1) {
    ann.edit(edit(`A${number}/x`, "ann", large));
    await hears(ann, `A${number} saved`);
    here.clock.pass(60_000);
  }
});

test("a refused edit and a repeated one stay in the commit of their group", async () => {
  const { here } = await brokenWorld(undefined);
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });

  ann.edit(writes("A1", "one"));
  await hears(ann, "A1 saved");

  const again = await joined(here, "A", { position: 2 });

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => again.edit(writes("A1", "one")),
    () => again.edit(edit("A2/x", "ann", [create("card")])),
    () => again.edit(writes("A3", "three")),
    () => bob.edit(writes("B2", "two", "bob")),
  );
  await hears(bob, "B2 saved");
  expect(answersOf(again)).toEqual(["A1 saved", "A2 refused objectExists", "A3 saved"]);
  expect(here.batches.map(({ entries }) => entries.length)).toEqual([1, 1, 1, 2]);
  expect(here.problems).toEqual([]);
});

test("an undo that was done before stays in the commit of its group", async () => {
  const { here } = await brokenWorld(undefined);
  const ann = await joined(here, "A");
  const bob = await joined(here, "B", { author: "bob" });
  const bot = await joined(here, "C", { author: "bot for ann" });

  bot.edit(asks("C1/x", "bot for ann", startRun("one")));
  await hears(bot, "C1 saved");
  bot.edit(edit("C2/x", "bot 2/ann", [set("card", "x", 1)]));
  await hears(bot, "C2 saved");
  ann.edit(asks("A1/x", "ann", undoRun(2)));
  await hears(ann, "A1 saved");

  await together(
    here,
    () => bob.edit(writes("B1", "one", "bob")),
    () => ann.edit(asks("A2/x", "ann", undoRun(2))),
    () => bob.edit(writes("B2", "two", "bob")),
    () => bob.edit(writes("B3", "three", "bob")),
  );
  await hears(bob, "B3 saved");
  expect(answersOf(ann)).toEqual(["A1 saved", "A2 undone"]);
  expect(here.batches.slice(-2).map(({ entries }) => entries.length)).toEqual([1, 2]);
  expect(here.problems).toEqual([]);
});

test("the operator hears of a held edit once, also when the room opens again", async () => {
  const { here } = await brokenWorld("another text");
  const ann = await holdsFor(here, "A", "ann");

  here.answer(async () => ({ tag: "fenced", fence: 2 }));

  const bob = await joined(here, "B", { author: "bob" });

  bob.edit(writes("B1", "one", "bob"));
  await hears(ann, "reconnect");
  here.answer((batch, really) => really(batch));

  const again = await joined(here, "A", { position: 1 });

  again.edit(writes("A1", "Мы вместе"));
  again.say({ case: "ping", value: {} });
  await hears(again, "pong");
  await settle();
  expect(here.problems).toHaveLength(1);
});

test.each(["missing", "doubled", "swapped"] as const)(
  "nobody hears the answer of another edit when the group arrives wrong at the core: %s",
  async (damage) => {
    const { here } = await brokenWorld(damage);
    const ann = await joined(here, "A");
    const bob = await joined(here, "B", { author: "bob" });
    const cy = await joined(here, "C", { author: "cy" });

    await together(
      here,
      () => bob.edit(writes("B1", "one", "bob")),
      () => ann.edit(writes("A1", "Мы вместе")),
      () => cy.edit(edit("C1/x", "cy", [set("no such card", "text", "three")])),
      () => bob.edit(writes("B2", "two", "bob")),
    );
    await hears(bob, "B2 saved");
    await hears(cy, "C1 refused objectMissing");
    expect(answersOf(bob)).toEqual(["B1 saved", "B2 saved"]);
    expect(answersOf(cy)).toHaveLength(1);
    expect(answersOf(ann)).toEqual(damage === "swapped" ? ["A1 saved"] : []);
    expect(new Set(storedIn(here)).size, "each once").toBe(storedIn(here).length);
  },
);

test("a later edit does not overtake one that got the answer of another edit", async () => {
  const { here, server } = await brokenWorld("the number before");
  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [set("no such card", "text", "one")]));
  await hears(ann, "A1 refused objectMissing");
  ann.edit(writes("A2", "Мы вместе"));
  await becomes(() => here.problems.length, 1);

  const again = await joined(here, "A", { position: 1 });

  again.edit(writes("A2", "Мы вместе"));
  again.edit(writes("A3", "later"));
  again.say({ case: "ping", value: {} });
  await hears(again, "pong");
  await settle();
  expect(storedIn(here), "what the journal got").toEqual(["O1"]);
  server.damage = undefined;

  const last = await joined(here, "A", { position: 1 });

  last.edit(writes("A2", "Мы вместе"));
  last.edit(writes("A3", "later"));
  await hears(last, "A3 saved");
  expect(storedIn(here), "in their order").toEqual(["O1", "A2", "A3"]);
});

test("a held edit that is refused after a trap does not count any more", async () => {
  const { here, server } = await brokenWorld("another text");

  await holdsFor(here, "A", "ann");
  server.damage = "a trap";

  const second = await joined(here, "A", { position: 1 });

  second.edit(writes("A1", "Мы вместе"));
  await hears(second, "reconnect");
  server.damage = "another text";

  const third = await joined(here, "A", { position: 1 });

  third.edit(writes("A1", "Мы вместе"));
  await hears(third, "A1 refused trapped");
  await holdsFor(here, "B", "bob");

  const cy = await holdsFor(here, "C", "cy");

  cy.say({ case: "ping", value: {} });
  await hears(cy, "pong");
  expect(here.rooms.state("canvas")).toBe("serving");
});

test("a canvas that is closed takes no save of an artifact either", async () => {
  const { here } = await brokenWorld("another text");
  const door = await here.rooms.door("canvas");

  await holdsFor(here, "A", "ann");
  await holdsFor(here, "B", "bob");
  expect(door.isOpen(), "before").toBe(true);
  await holdsFor(here, "C", "cy");
  expect(door.isOpen(), "after").toBe(false);

  const answers = await Promise.all(
    [1, 2].map(async () => {
      await settle();

      return here.rooms.door("canvas").then(() => "a door", String);
    }),
  );

  expect(answers.at(-1)).toBe('Error: this server keeps the canvas "canvas" closed');
  expect(here.rooms.state("canvas")).toBe("closed");
});
