import type { Finding } from "@sanguine.build/journal";
import type { Edit } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { create, edit, set } from "../../core/test/words.ts";
import { joinAnswerMs, looks, unusedMs } from "../src/budget.ts";
import { type Asked, openLook } from "../src/look.ts";
import {
  becomes,
  eventually,
  hears,
  joined,
  named,
  newTab,
  openWorld,
  passesMs,
  passUntil,
  settle,
  type Tab,
  withDigest,
  type World,
} from "./harness.ts";

const card = named(edit("A1/x", "ann", [create("card", { x: 0 })]).edit);
const note = named(edit("B1/x", "ann", [create("note", { x: 0 })]).edit);
const other = named(edit("A1/o", "ann", [create("other", { x: 0 })]).edit);

const madeAt = (made: Edit, at: number, madeIn = "history"): Edit =>
  withDigest({ ...made, madeAt: at, madeIn });

const withRandom = (made: Edit, random: Uint8Array): Edit => withDigest({ ...made, random });

const send = (tab: Tab, value: Edit): void => {
  tab.say({ case: "edit", value });
};

const asks = (tab: Tab, { number, digest, madeIn, madeAt, random }: Edit): void => {
  tab.say({ case: "question", value: { editNumber: number, digest, madeIn, madeAt, random } });
};

const entriesIn = ({ database }: World): number =>
  database.prepare("SELECT position FROM entry").all().length;

async function takeOver(here: World, last: Tab): Promise<void> {
  await here.another();
  send(last, { ...named(edit("Z1/x", "ann", [create("late")]).edit), clientId: "A", number: 99 });
  await hears(last, "reconnect");
}

function holdFinds(here: World): () => void {
  const { promise, resolve } = Promise.withResolvers<void>();

  here.finds(async (really) => {
    await promise;

    return really();
  });

  return resolve;
}

async function withCard(): Promise<{ here: World; ann: Tab }> {
  const here = openWorld();
  const ann = await joined(here, "A");

  send(ann, card);
  await hears(ann, "A1 saved");

  return { here, ann };
}

test("an edit that is in the log is saved where it is, under any number and client id", async () => {
  const { here, ann } = await withCard();
  const move = madeAt(named(edit("A2/x", "ann", [set("card", "x", 1)]).edit), 1);

  send(ann, move);
  await hears(ann, "A2 saved");
  send(ann, { ...move, number: 3 });
  await hears(ann, "A3 saved");
  expect(ann.savedAt).toEqual(["A1 at 1", "A2 at 2", "A3 at 2"]);
  expect(here.looks, "the room remembers what it stored").toEqual([]);

  await takeOver(here, ann);

  const bob = await joined(here, "B");

  send(bob, { ...move, clientId: "B", number: 7 });
  await hears(bob, "B7 saved");
  expect(bob.savedAt).toEqual(["B7 at 2"]);
  expect(here.looks).toEqual([1]);
  expect(entriesIn(here)).toBe(2);
  expect(here.problems).toEqual([]);
});

test("one edit from two pages at once is stored once", async () => {
  const here = openWorld();
  const [ann, bob] = [await joined(here, "A"), await joined(here, "B")];
  const { promise, resolve } = Promise.withResolvers<void>();

  here.answer(async (batch, really) => {
    await promise;

    return really(batch);
  });
  send(ann, { ...note, clientId: "A", number: 9 });
  await becomes(() => here.batches.length, 1);
  send(ann, card);
  send(bob, { ...card, clientId: "B" });
  await settle();
  resolve();
  await hears(ann, "A1 saved");
  await hears(bob, "B1 saved");
  expect([...ann.savedAt, ...bob.savedAt]).toEqual(["A9 at 1", "A1 at 2", "B1 at 2"]);
  expect(entriesIn(here)).toBe(2);
  expect(here.problems).toEqual([]);
});

test.for(["after the look", "before the look", "unknown first"] as const)(
  "an edit whose batch is on its way is stored once when it comes again, and the batch ends %s",
  async (when) => {
    const { here, ann } = await withCard();
    const move = named(edit("A2/x", "ann", [set("card", "x", 1)]).edit);

    await takeOver(here, ann);

    const [first, bob] = [await joined(here, "A"), await joined(here, "B")];
    const [batch, look] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    let commits = 0;

    here.answer(async (sent, really) => {
      commits += 1;

      if (when === "unknown first" && commits === 1) {
        await really(sent);
        await batch.promise;

        return { tag: "unknown" };
      }

      await batch.promise;

      return really(sent);
    });
    send(first, move);
    await becomes(() => commits, 1);
    here.finds(async (really) => {
      const finding = await really();

      await look.promise;

      return finding;
    });
    send(bob, { ...move, clientId: "B", number: 7 });
    await becomes(() => here.looks, [1, 1]);

    const [early, late] = when === "before the look" ? [batch, look] : [look, batch];

    early.resolve();
    await settle();
    expect(bob.savedAt, "only the batch says it").toEqual(early === batch ? ["B7 at 2"] : []);
    late.resolve();
    await settle();
    await passUntil(here, bob, "B7 saved");
    await hears(first, "A2 saved");
    expect([...first.savedAt, ...bob.savedAt]).toEqual(["A2 at 2", "B7 at 2"]);
    expect(entriesIn(here)).toBe(2);
    expect(here.problems).toEqual([]);
  },
);

test("an edit id with another content is refused, from memory and from the log", async () => {
  const { here, ann } = await withCard();
  const changed = withRandom(other, card.random);

  send(ann, { ...changed, number: 2 });
  await hears(ann, "A2 refused otherContent");
  await takeOver(here, ann);

  const again = await joined(here, "A");

  send(again, { ...changed, number: 3 });
  await hears(again, "A3 refused otherContent");
  expect(entriesIn(here)).toBe(1);
});

test("an edit that was made above the head is refused after a look", async () => {
  const { here, ann } = await withCard();

  send(ann, { ...madeAt(note, 1), clientId: "A", number: 2 });
  await hears(ann, "A2 saved");
  expect(here.looks).toEqual([]);
  send(ann, { ...madeAt(other, 3), number: 3 });
  await hears(ann, "A3 refused placeAboveHead");
  expect(here.looks).toEqual([1]);
});

test("nobody can tell about an edit from an unknown history", async () => {
  const { here, ann } = await withCard();

  send(ann, { ...madeAt(note, 0, "nobody knows it"), clientId: "A", number: 2 });
  await hears(ann, "A2 cannotTell");
  expect(entriesIn(here)).toBe(1);
});

test.for([
  [0, "A9 cannotTell"],
  [1, "A9 cannotTell"],
  [2, "A9 saved"],
] as const)(
  "when the log begins at 3, an edit that was made at %i is: %s",
  async ([at, answer]) => {
    const here = openWorld();
    const ann = await joined(here, "A");

    for (const number of [1, 2, 3]) {
      ann.edit(edit(`A${number}/x`, "ann", [create(`card ${number}`)]));
    }

    await hears(ann, "A3 saved");
    await takeOver(here, ann);
    here.finds(async (really) => {
      const finding = await really();

      return finding.tag === "found" ? { ...finding, start: 3 } : finding;
    });

    const again = await joined(here, "A");

    send(again, { ...madeAt(other, at), number: 9 });
    await hears(again, answer);
  },
);

test("a canvas that nobody uses stays while an edit of a page that left waits for the look", async () => {
  const { here, ann } = await withCard();
  const move = named(edit("A2/x", "ann", [set("card", "x", 1)]).edit);

  await takeOver(here, ann);

  const answer = holdFinds(here);
  const again = await joined(here, "A");

  send(again, move);
  await becomes(() => here.looks.length, 1);
  again.leaves();
  await passesMs(here, 3 * unusedMs);
  expect(here.rooms.state("canvas")).toBe("serving");
  expect(entriesIn(here)).toBe(1);
  answer();
  await passesMs(here, unusedMs);
  await becomes(() => here.rooms.state("canvas"), "closed");
  expect(entriesIn(here), "the edit is stored first").toBe(2);
});

test("after a restore, the position to which the canvas went back counts", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  for (const number of [1, 2, 3]) {
    ann.edit(edit(`A${number}/x`, "ann", [create(`card ${number}`)]));
  }

  await hears(ann, "A3 saved");
  here.database.exec(`UPDATE canvas SET history = 'restored', extended = NULL,
    earlier = json_insert(earlier, '$[#]', json_object('history', 'history', 'backTo', 1))`);
  send(ann, { ...note, clientId: "A", number: 8 });
  await hears(ann, "reconnect");
  here.finds(async (really) => {
    const finding = await really();

    return finding.tag === "found" ? { ...finding, start: 3 } : finding;
  });

  const again = await joined(here, "A");

  send(again, { ...madeAt(other, 3), number: 9 });
  await hears(again, "A9 cannotTell");
  send(again, { ...madeAt(other, 3, "restored"), number: 10 });
  await hears(again, "A10 saved");
});

test("an edit that the journal knows and the look did not find is saved, and somebody hears of it", async () => {
  const { here, ann } = await withCard();
  const move = madeAt(named(edit("A2/x", "ann", [set("card", "x", 1)]).edit), 1);

  send(ann, move);
  await hears(ann, "A2 saved");
  await takeOver(here, ann);
  here.finds(async (really) => {
    const finding = await really();

    return finding.tag === "found" ? { ...finding, edits: [undefined] } : finding;
  });

  const bob = await joined(here, "B");

  send(bob, { ...move, clientId: "B", number: 7 });
  await hears(bob, "B7 saved");
  expect(bob.savedAt).toEqual(["B7 at 2"]);
  expect(entriesIn(here)).toBe(2);
  expect(here.problems).toHaveLength(1);
});

test("what needs no look passes an edit that waits for one, and each client keeps its order", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const [bob, eve] = [await joined(here, "B"), await joined(here, "E")];

  send(bob, note);
  send(bob, { ...madeAt(named(edit("B2/x", "ann", [set("note", "x", 1)]).edit), 1), number: 2 });
  send(eve, { ...madeAt(other, 1), clientId: "E" });
  await hears(eve, "E1 saved");
  expect(bob.heard.filter((line) => line.startsWith("B"))).toEqual([]);
  letGo();
  await hears(bob, "B2 saved");
  expect(bob.savedAt).toEqual(["B1 at 3", "B2 at 4"]);
});

test("the edits that wait go into one question", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const again = await joined(here, "A");

  for (let number = 2; number <= 41; number += 1) {
    again.edit(edit(`A${number}/x`, "ann", [create(`card ${number}`)]));
  }

  await eventually("a question", () => here.looks.length > 0);
  letGo();
  await hears(again, "A41 saved");
  expect(here.looks).toEqual([40]);
});

test("a page that connects again gives up what its older connection still waits for", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const [bob, eve] = [await joined(here, "B", { page: 1 }), await joined(here, "E", { page: 2 })];

  send(bob, note);
  send(eve, { ...other, clientId: "E" });
  await becomes(() => here.looks, [2]);
  eve.leaves();

  const again = await joined(here, "B", { page: 1 });

  letGo();
  await hears(again, "entry 2 is E1");
  again.say(
    {
      case: "edit",
      value: { ...madeAt(named(edit("B2/x", "ann", [create("last")]).edit), 2), number: 2 },
    },
    2,
  );
  await hears(again, "B2 saved");
  expect(again.savedAt).toEqual(["B2 at 3"]);
  expect(entriesIn(here)).toBe(3);
});

test("a page that goes on under a new client id gives up what still waits under the old one", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const [bob, eve] = [await joined(here, "B", { page: 1 }), await joined(here, "E", { page: 2 })];

  send(bob, note);
  send(eve, { ...other, clientId: "E" });
  await becomes(() => here.looks, [2]);

  const again = newTab(here, "ann");

  again.say({
    case: "hello",
    value: {
      ...{ protocol: 6, clientId: "", historyId: "", position: 0, pass: "" },
      page: new Uint8Array(16).fill(1),
    },
  });
  await eventually("a welcome", () => again.heard.length > 0);
  expect(bob.connection()).toBe("closed");
  letGo();
  await hears(eve, "E1 saved");
  await settle();
  expect(entriesIn(here)).toBe(2);
});

test("a page id of another person ends no connection", async () => {
  const here = openWorld();
  const ann = await joined(here, "A", { page: 1 });

  await joined(here, "B", { author: "bob", page: 1 });
  expect(ann.connection()).toBe("open");
});

test("an edit keeps its turn when its page connects again and sends it again", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const [bob, eve] = [await joined(here, "B", { page: 1 }), await joined(here, "E", { page: 2 })];

  send(bob, note);
  send(eve, { ...other, clientId: "E" });
  await becomes(() => here.looks, [2]);

  const again = await joined(here, "B", { page: 1 });
  const third = await joined(here, "B", { page: 1 });

  expect(again.connection()).toBe("closed");
  send(third, note);
  letGo();
  await hears(third, "B1 saved");
  await hears(eve, "E1 saved");
  expect([...third.savedAt, ...eve.savedAt]).toEqual(["B1 at 2", "E1 at 3"]);
});

test("a second open page with the same client id gets a new one, and the first page goes on", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const first = await joined(here, "B", { page: 1 });

  send(first, note);
  await becomes(() => here.looks, [1]);

  const second = newTab(here, "ann");

  second.say({
    case: "hello",
    value: {
      ...{ protocol: 6, clientId: "B", historyId: "", position: 0, pass: "" },
      page: new Uint8Array(16).fill(2),
    },
  });
  await eventually("a welcome", () => second.heard.length > 0);
  expect(second.heard[0]).toMatch(/^welcome ann as id-\d+ at 1$/u);
  letGo();
  await hears(first, "B1 saved");
  await hears(second, "entry 2 is B1");
  expect(first.connection()).toBe("open");
});

test("of two pages that come at once with the same client id, one gets a new one, and both stay open", async () => {
  const { here } = await withCard();
  const tabs = [newTab(here, "ann"), newTab(here, "ann")];

  here.clients.set("B", "ann");

  for (const [index, tab] of tabs.entries()) {
    tab.say({
      case: "hello",
      value: {
        ...{ protocol: 6, clientId: "B", historyId: "", position: 0, pass: "" },
        page: new Uint8Array(16).fill(index + 1),
      },
    });
  }

  await eventually("two welcomes", () => tabs.every(({ heard }) => heard.length > 0));
  await settle();
  expect(tabs.map((tab) => tab.connection())).toEqual(["open", "open"]);
  expect(tabs.map(({ heard }) => heard[0])).toEqual([
    "welcome ann as B at 1",
    expect.stringMatching(/^welcome ann as id-\d+ at 1$/u),
  ]);
});

type Call = "knows" | "remember";

function slowClients(silent: ReadonlySet<Call>) {
  const late: Array<() => void> = [];

  const wait = async (call: Call): Promise<void> =>
    silent.has(call)
      ? new Promise((resolve) => {
          late.push(resolve);
        })
      : undefined;

  const clients = {
    knows: async (_: string, client: string) => {
      await wait("knows");

      return client === "B";
    },
    remember: async () => wait("remember"),
  };

  const answerLate = () => {
    for (const answer of late.splice(0)) {
      answer();
    }
  };

  return { late, clients, answerLate };
}

const saysHello = (tab: Tab, clientId: string): void => {
  tab.say({
    case: "hello",
    value: {
      ...{ protocol: 6, clientId, historyId: "", position: 0, pass: "" },
      page: new Uint8Array(16).fill(1),
    },
  });
};

test.each([
  ["knows", "B", /^welcome ann as (B) at 0$/u],
  ["remember", "", /^welcome ann as (id-\d+) at 0$/u],
] as const)(
  "a page that gets no answer to `%s` leaves after 5 seconds, comes again, and saves its edit once",
  async (call, clientId, welcome) => {
    const silent = new Set<Call>([call]);
    const { late, clients, answerLate } = slowClients(silent);
    const here = openWorld({ clients });
    const tab = newTab(here, "ann");

    saysHello(tab, clientId);
    await becomes(() => late.length, 1);
    here.clock.pass(joinAnswerMs - 1);
    await settle();
    expect(tab.connection()).toBe("open");
    here.clock.pass(1);
    await becomes(tab.connection, "closed");
    expect(here.problems.map(({ error }) => String(error.cause))).toEqual([
      "NoAnswer: the list of client ids gave no answer in 5 seconds",
    ]);

    silent.clear();

    const again = newTab(here, "ann");

    saysHello(again, clientId);
    await eventually("a welcome", () => again.heard.length > 0);

    const [, id = "nobody"] = welcome.exec(again.heard[0] ?? "") ?? [];
    const mine = named({ ...note, clientId: id });

    send(again, mine);
    await hears(again, `${id}1 saved`);

    answerLate();
    await settle();
    send(again, mine);
    await settle();
    expect(tab.heard, "what the page of the late answer hears").toEqual([]);
    expect(again.connection()).toBe("open");
    expect(entriesIn(here)).toBe(1);
    expect(here.problems).toHaveLength(1);
  },
);

test("both questions about a client id share the 5 seconds", async () => {
  const { late, clients, answerLate } = slowClients(new Set<Call>(["knows", "remember"]));
  const here = openWorld({ clients });
  const tab = newTab(here, "ann");

  saysHello(tab, "C");
  await becomes(() => late.length, 1);
  here.clock.pass(joinAnswerMs - 1000);
  answerLate();
  await becomes(() => late.length, 1);
  expect(tab.connection()).toBe("open");
  here.clock.pass(1000);
  await becomes(tab.connection, "closed");
});

test("nobody hears of a client id without an answer when its page has left before", async () => {
  const { late, clients } = slowClients(new Set<Call>(["knows"]));
  const here = openWorld({ clients });
  const tab = newTab(here, "ann");

  saysHello(tab, "B");
  await becomes(() => late.length, 1);
  tab.leaves();
  here.clock.pass(joinAnswerMs);
  await settle();
  expect(here.problems).toEqual([]);
});

test("a page that connects again and leaves takes back what it did not send again", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const bob = await joined(here, "B", { page: 1 });

  send(bob, note);
  await eventually("a question", () => here.looks.length > 0);
  (await joined(here, "B", { page: 1 })).leaves();

  const next = await joined(here, "B", { page: 2 });

  letGo();
  send(next, { ...madeAt(named(edit("B2/x", "ann", [create("last")]).edit), 1), number: 2 });
  await hears(next, "B2 saved");
  expect(next.savedAt).toEqual(["B2 at 2"]);
});

test("a page asks about an edit, and nothing is stored", async () => {
  const { here, ann } = await withCard();

  asks(ann, card);
  await hears(ann, "found 1 at 1");
  asks(ann, { ...note, number: 2 });
  await hears(ann, "found 2 not up to 1");
  asks(ann, { ...withRandom(other, card.random), number: 3 });
  await hears(ann, "found 3 refused otherContent");
  asks(ann, { ...madeAt(note, 0, "nobody knows it"), number: 4 });
  await hears(ann, "found 4 cannotTell");
  await takeOver(here, ann);

  const again = await joined(here, "A");

  asks(again, { ...card, number: 5 });
  await hears(again, "found 5 at 1");
  asks(again, { ...note, number: 6 });
  await hears(again, "found 6 not up to 1");
  expect(entriesIn(here)).toBe(1);
});

test("a room that opens again on the same server looks for an edit that was on its way", async () => {
  const { here, ann } = await withCard();
  const move = madeAt(named(edit("A2/x", "ann", [set("card", "x", 1)]).edit), 1);
  const bob = await joined(here, "B");
  let claims = 0;

  here.beforeClaim(async () => {
    claims += 1;
  });
  here.answer(async (batch, really) => {
    await really(batch);

    return { tag: "unknown" };
  });
  send(ann, move);
  await becomes(() => entriesIn(here), 2);
  here.finds(async () => ({ tag: "other_fence", fence: 99 }));
  asks(bob, madeAt(note, 0, "another history"));
  await hears(ann, "reconnect");
  expect(ann.savedAt, "nobody heard of it").toEqual(["A1 at 1"]);
  here.answer((batch, really) => really(batch));
  here.finds((really) => really());

  const again = await joined(here, "A", { position: 1 });

  expect(claims).toBe(1);
  send(again, move);
  await hears(again, "A2 saved");
  expect(again.savedAt).toEqual(["A2 at 2"]);
  expect(here.looks).toEqual([1, 1]);
  expect(entriesIn(here)).toBe(2);
});

test("edits of one page keep their order when the journal knows another one of their batch", async () => {
  const { here, ann } = await withCard();
  const move = madeAt(named(edit("A2/x", "ann", [set("card", "x", 1)]).edit), 1);

  send(ann, move);
  await hears(ann, "A2 saved");
  await takeOver(here, ann);
  here.finds(async (really) => {
    const finding = await really();

    return finding.tag === "found" ? { ...finding, edits: [undefined] } : finding;
  });

  const bob = await joined(here, "B");

  send(bob, { ...move, clientId: "B", number: 3 });
  send(bob, madeAt(named(edit("B4/x", "ann", [create("second")]).edit), 2));
  send(bob, madeAt(named(edit("B5/x", "ann", [create("second", { x: 5 })]).edit), 2));
  await hears(bob, "B5 refused objectExists");
  expect(bob.savedAt).toEqual(["B3 at 2", "B4 at 3"]);
  expect(entriesIn(here)).toBe(3);
});

test("an edit that is put back while its question is on its way can ask again", async () => {
  const kept = looks.kept;

  looks.kept = 1;

  try {
    const { here, ann } = await withCard();
    const bob = await joined(here, "B");
    const letGo = holdFinds(here);
    const batch = Promise.withResolvers<void>();

    const add = (number: number): Edit =>
      madeAt(named(edit(`A${number}/x`, "ann", [create(`more ${number}`)]).edit), 2);

    here.answer(async (sent, really) => {
      await batch.promise;

      return sent.entries.length > 1 ? { tag: "failed", reason: "too_large" } : really(sent);
    });
    send(ann, madeAt(add(2), 1));
    await becomes(() => here.batches.length, 2);

    for (const number of [3, 4, 5]) {
      send(ann, add(number));
    }

    send(bob, madeAt(note, 2));
    await becomes(() => here.looks.length, 1);
    batch.resolve();
    await hears(ann, "A4 saved");
    await settle();
    letGo();
    await hears(ann, "A5 saved");
    await hears(bob, "B1 saved");
    expect(entriesIn(here)).toBe(6);
  } finally {
    looks.kept = kept;
  }
});

test("a late answer to a look does not replace what the journal said after it", async () => {
  const { here, ann } = await withCard();
  const bob = await joined(here, "B");
  const letGo = holdFinds(here);
  const [first, third] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const late = madeAt(note, 2);
  const before = here.batches.length;
  let commits = 0;

  here.answer(async (sent, really) => {
    commits += 1;

    if (commits === 2) {
      return { tag: "known", edits: [undefined, { position: 2, digest: late.digest }] };
    }

    await (commits === 1 ? first : third).promise;

    return really(sent);
  });
  send(ann, madeAt(named(edit("A2/x", "ann", [create("two")]).edit), 1));
  await becomes(() => commits, 1);
  send(ann, madeAt(named(edit("A3/x", "ann", [create("three")]).edit), 1));
  send(bob, late);
  await becomes(() => here.looks, [1]);
  first.resolve();
  await becomes(() => commits, 3);
  letGo();
  await settle();
  third.resolve();
  await hears(bob, "B1 saved");
  expect(bob.savedAt).toEqual(["B1 at 2"]);
  expect(here.batches.slice(before).map(({ entries }) => entries.length)).toEqual([1, 2, 1]);
});

test("what stays true under a newer owner is said while nobody knows if the claim holds", async () => {
  const { here, ann } = await withCard();

  ann.say({ case: "edit", value: named(edit("A5/x", "ann", [create("two")]).edit) }, 5);
  await hears(ann, "A5 saved");
  await takeOver(here, ann);
  here.finds(async (really) => {
    const finding = await really();

    return finding.tag === "found" ? { ...finding, start: 3 } : finding;
  });
  here.confirm(() => new Promise(() => {}));

  const [again, bob] = [await joined(here, "A"), await joined(here, "B")];

  again.say({ case: "edit", value: { ...madeAt(other, 2), number: 2 } }, 5);
  await hears(again, "A2 forgotten");
  asks(bob, { ...note, number: 4 });
  await hears(bob, "found 4 cannotTell");
  send(bob, note);
  await hears(bob, "B1 cannotTell");
  asks(bob, { ...madeAt(note, 0, "another history"), number: 5 });
  send(bob, { ...madeAt(note, 0, "another history"), number: 6 });
  await settle();
  expect(bob.heard.filter((line) => /\b(5|B6)\b/u.test(line))).toEqual([]);
});

test("many questions with a sad answer cost one question about the claim", async () => {
  const { here, ann } = await withCard();
  const before = here.questions();

  for (let number = 1; number <= 40; number += 1) {
    asks(ann, { ...madeAt(note, 0, "another history"), number });
  }

  await hears(ann, "found 40 cannotTell");
  expect(here.questions() - before).toBeLessThanOrEqual(2);
});

test("the room does not ask the journal for a page that has left", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const bob = await joined(here, "B");

  asks(bob, note);
  await becomes(() => here.looks, [1]);

  for (let page = 1; page <= 20; page += 1) {
    const tab = await joined(here, `P${page}`);

    asks(tab, { ...other, number: page });
    tab.leaves();
  }

  asks(bob, { ...other, number: 2 });
  await settle();
  letGo();
  await hears(bob, "found 2 not up to 1");
  expect(here.looks).toEqual([1, 1]);
});

test("a planned stop does not wait for a look, and decides nothing after it", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const letGo = holdFinds(here);
  const bob = await joined(here, "B");
  const before = here.clock.now();

  send(bob, note);
  await becomes(() => here.looks, [1]);
  await here.rooms.stop();
  letGo();
  await settle();
  expect(here.clock.now()).toBe(before);
  expect(bob.heard.at(-1)).toBe("reconnect");
  expect(bob.savedAt).toEqual([]);
  expect(entriesIn(here)).toBe(1);
  expect(await here.journal.claim("canvas", "the next server", "next")).toMatchObject({
    tag: "claimed",
  });
  expect(here.problems).toEqual([]);
});

test("a look that ends during a planned stop starts no batch", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const [first, bob] = [await joined(here, "A"), await joined(here, "B")];
  const batch = Promise.withResolvers<void>();
  const before = here.batches.length;

  here.answer(async (sent, really) => {
    await batch.promise;

    return really(sent);
  });
  send(first, madeAt(named(edit("A2/x", "ann", [set("card", "x", 1)]).edit), 1));
  await becomes(() => here.batches.length, before + 1);

  const letGo = holdFinds(here);

  send(bob, note);
  await becomes(() => here.looks.length, 1);

  const stopped = here.rooms.stop();

  letGo();
  await settle();
  batch.resolve();
  await stopped;
  expect(first.savedAt).toEqual(["A2 at 2"]);
  expect(bob.savedAt).toEqual([]);
  expect(here.batches).toHaveLength(before + 1);
  expect(entriesIn(here)).toBe(2);
});

test("a question about an entry that is not confirmed yet waits for its batch", async () => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  const [first, bob] = [await joined(here, "A"), await joined(here, "B")];
  const { promise, resolve } = Promise.withResolvers<void>();

  here.answer(async (sent, really) => {
    const answer = await really(sent);

    await promise;

    return answer;
  });
  send(first, { ...note, clientId: "A", number: 2 });
  await becomes(() => here.batches.length, 3);
  asks(bob, { ...note, number: 5 });
  await becomes(() => here.looks, [1, 1]);
  await settle();
  expect(bob.heard.filter((line) => line.startsWith("found"))).toEqual([]);
  resolve();
  await hears(bob, "found 5 at 2");
});

test("an edit with the digest of another one ends the connection", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");

  send(ann, { ...card, digest: note.digest });
  await eventually("the end of the connection", () => ann.connection() === "closed");
  expect(entriesIn(here)).toBe(0);
});

test.for<[what: string, find: (really: () => Promise<Finding>) => Promise<Finding>]>([
  ["throws", () => Promise.reject(new Error("no database"))],
  [
    "comes from an older copy",
    async (really) => {
      const finding = await really();

      return finding.tag === "found" ? { ...finding, head: 0, edits: [undefined] } : finding;
    },
  ],
])("a look that %s is made again", async ([, find]) => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);

  let tries = 0;

  here.finds((really) => {
    tries += 1;

    return tries < 3 ? find(really) : really();
  });

  const again = await joined(here, "A");

  send(again, { ...card, number: 2 });
  await passUntil(here, again, "A2 saved");
  expect(again.savedAt).toEqual(["A2 at 1"]);
  expect(here.looks).toEqual([1, 1, 1]);
  expect(here.problems).toEqual([]);
});

test.for<Finding>([
  { tag: "other_fence", fence: 9 },
  { tag: "restored", history: "new", earlier: ["history"] },
])("a look that says $tag ends the room", async (finding) => {
  const { here, ann } = await withCard();

  await takeOver(here, ann);
  here.finds(async () => finding);

  const again = await joined(here, "A");

  send(again, { ...card, number: 2 });
  await hears(again, "reconnect");
  expect(again.savedAt).toEqual([]);
});

test("a forgotten edit names the position up to which the log does not have it", async () => {
  const { here, ann } = await withCard();

  ann.say({ case: "edit", value: { ...madeAt(note, 1), clientId: "A", number: 5 } }, 5);
  await hears(ann, "A5 saved");
  ann.say({ case: "edit", value: { ...madeAt(other, 1), number: 2 } }, 5);
  await hears(ann, "A2 forgotten");
  expect(ann.forgotten).toEqual(["A2 up to 2"]);
  expect(entriesIn(here)).toBe(2);
});

const madeBy = (number: number): Asked => ({
  named: {
    ...{ madeIn: "h", madeAt: number, digest: new Uint8Array(32) },
    random: new Uint8Array(new Uint32Array([number, 0, 0, 0]).buffer),
  },
  ...{ seen: undefined, isAsking: false },
});

test("the look remembers its newest edits, and asks for what is older", () => {
  let head = 0;

  const look = openLook({
    journal: { find: () => new Promise(() => {}) },
    ...{ canvas: "canvas", claim: { history: "h", fence: 1, head: 0, earlier: [], wasFree: true } },
    ...{ clock: { now: () => 0, sleep: () => new Promise<void>(() => {}) } },
    ...{ stopped: new AbortController().signal, head: () => head },
    ...{
      stepDown: () => {},
      restored: () => {},
      goOn: () => {},
      beforeRetry: () => {},
      nextTurn: async () => {},
    },
  });

  for (let number = 0; number <= looks.kept; number += 1) {
    head += 1;
    look.remember([{ ...madeBy(number).named, position: head }]);
  }

  expect(look.judge(madeBy(0)), "the oldest").toEqual({ tag: "ask" });
  expect(look.judge(madeBy(1))).toEqual({
    tag: "there",
    outcome: { case: "saved", value: { position: 2 } },
    needsClaim: false,
  });

  const unknown = (at: number): Asked => ({
    ...madeBy(at),
    named: { ...madeBy(at).named, random: new Uint8Array(16).fill(255) },
  });

  expect(look.judge(unknown(0))).toEqual({ tag: "ask" });
  expect(look.judge(unknown(1))).toEqual({ tag: "not there", upTo: head });
});

type Real = (...given: Array<object>) => object;

async function stepsOf(work: () => Promise<void>): Promise<number> {
  let steps = 0;

  function watch(list: object, name: string, cost: (self: object) => number): () => void {
    const usual = Object.getOwnPropertyDescriptor(list, name) ?? {};

    Object.defineProperty(list, name, {
      ...usual,
      value: new Proxy(usual.value, {
        apply: (real: Real, self: object, given: Array<object>) => {
          steps += cost(self);

          return real.apply(self, given);
        },
      }),
    });

    return () => {
      Object.defineProperty(list, name, usual);
    };
  }

  const ends = [
    watch(Map.prototype, "get", () => 1),
    watch(Array.prototype, "push", () => 1),
    watch(Array.prototype, "filter", (self) => (Array.isArray(self) ? self.length : 0)),
  ];

  try {
    await work();
  } finally {
    for (const end of ends) {
      end();
    }
  }

  return steps;
}

test.for(["questions", "edits", "edits that come again"] as const)(
  "%s that wait for the journal cost the same work each, however many wait",
  async (what) => {
    const costOf = async (pages: number): Promise<number> => {
      const { here, ann } = await withCard();

      await takeOver(here, ann);

      const letGo = holdFinds(here);
      const names = Array.from({ length: pages }, (_, index) => `P${index}`);
      const each = 60;

      const sendAll = async () => {
        for (const [index, name] of names.entries()) {
          const tab = await joined(here, name, { page: index + 1 });

          for (let number = 1; number <= each; number += 1) {
            const made = named(edit(`${name}${number}/x`, "ann", [create(name)]).edit);

            (what === "questions" ? asks : send)(tab, { ...made, clientId: name, number });
          }
        }

        await settle();
      };

      if (what === "edits that come again") {
        await sendAll();
      }

      const steps = await stepsOf(sendAll);

      letGo();
      await here.stops();

      return steps / (pages * each);
    };

    const [few, many] = [await costOf(4), await costOf(16)];

    expect(many / few, `${few} and ${many} steps for each`).toBeLessThan(1.5);
  },
);
