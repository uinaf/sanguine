import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ReconnectReason, RefusalReason } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { otherSecret, secret, signByHand } from "../../access/test/by-hand.ts";
import { strangeNames } from "../../access/test/names.ts";
import { decodeCoreInput, encodeCoreInput, GrantSource, type Grant } from "../../core/gen/core.ts";
import {
  asks,
  create,
  edit,
  endRun,
  newCore,
  set,
  startRun,
  undoRun,
} from "../../core/test/words.ts";
import {
  claims,
  clockMarginMs,
  dragsMs,
  holdMs,
  joinAnswerMs,
  leastMessageBytes,
  releasedMs,
  usualWindows,
  strangers,
  unusedMs,
  usualMemory,
} from "../src/budget.ts";
import { newOut } from "../src/out.ts";
import type { Cost } from "../src/debts.ts";
import { openRooms, type Passes, type Reached } from "../src/rooms.ts";
import {
  pageOf,
  becomes,
  hears,
  joined,
  named,
  newTab,
  openWorld,
  passesMs,
  settle,
  trappingCore,
  type Tab,
  type World,
} from "./harness.ts";

const passNeeded = "reconnect";
const minute = 60_000;

const usual: Passes = { secrets: [secret], watches: true, reach: "this_computer" };

function world(passes: Partial<Passes> = {}, requireAgentApproval = false) {
  const cost = { claims: 0, reads: 0, questions: 0 };

  const here = openWorld({
    requireAgentApproval,
    passes: { ...usual, ...passes },
    clients: {
      knows: async () => {
        cost.questions += 1;

        return true;
      },
      remember: async () => {
        cost.questions += 1;
      },
    },
  });

  here.beforeClaim(async () => {
    cost.claims += 1;
  });
  here.reads((from, after, really) => {
    cost.reads += 1;

    return really(from, after);
  });

  return { here, cost };
}

type Claims = Parameters<typeof signByHand>[0];

function passOf({ clock }: World, claims: Claims = {}, key = secret): string {
  const iat = Math.floor(clock.now() / 1000);

  return signByHand(
    {
      ...{ sub: "ann", name: "Ann", canvas: "canvas", history: "history", scope: "view edit" },
      ...{ position: 0, iat, exp: iat + 600, ...claims },
    },
    undefined,
    key,
  );
}

function visits(here: World, pass: string, clientId = "A") {
  const tab = newTab(here, null);

  tab.say({
    case: "hello",
    value: { protocol: 7, clientId, historyId: "", position: 0, pass, page: pageOf(clientId) },
  });

  return tab;
}

async function enters(here: World, claims: Claims = {}, clientId = "A") {
  const tab = visits(here, passOf(here, claims), clientId);

  await becomes(() => tab.heard.some((line) => line.startsWith("rights")), true);

  return tab;
}

test.each([
  ["no pass", () => "", ["not_ours"]],
  ["a wrong signature", (here: World) => passOf(here, {}, otherSecret), ["not_ours"]],
  ["a pass that has ended", (here: World) => passOf(here, { iat: -1200, exp: -600 }), []],
  [
    "a pass for another canvas",
    (here: World) => passOf(here, { canvas: "other" }),
    ["other_canvas"],
  ],
])("a stranger with %s costs no claim, no load and no question", async (_name, pass, told) => {
  const { here, cost } = world();
  const tab = visits(here, pass(here));

  await becomes(tab.connection, "closed");
  await settle();
  expect(tab.heard).toEqual([passNeeded]);
  expect(tab.reason()).toBe(ReconnectReason.passNeeded);
  expect(cost).toEqual({ claims: 0, reads: 0, questions: 0 });
  expect(here.rooms.state("canvas")).toBe("closed");
  expect(here.problems.map(({ error }) => error.message)).toEqual(
    told.map((why) => `a page needs a new pass: ${why}`),
  );
  expect(here.clock.sleeping()).toEqual([]);
});

test("a pass says who somebody is and what they may do", async () => {
  const { here } = world();
  const ann = await enters(here);

  const bot = await enters(
    here,
    { act: { sub: "planner", name: "Planner" }, scope: "view comment" },
    "B",
  );

  expect(ann.heard).toEqual(["welcome ann as A at 0", "rights canView canEdit"]);
  expect(bot.heard).toEqual(["welcome planner for ann as B at 0", "rights canView canComment"]);
});

test.each([
  ["of another history", { history: "older" }],
  ["from a position that the canvas has not reached", { position: 1 }],
])("a pass %s ends once the canvas is open", async (_name, claims) => {
  const { here, cost } = world();
  const tab = visits(here, passOf(here, claims));

  await becomes(tab.connection, "closed");
  expect(tab.heard).toEqual([passNeeded]);
  expect(tab.reason()).toBe(ReconnectReason.passNeeded);
  expect(cost.questions).toBe(0);
});

test("without a timer, nothing goes to somebody whose pass is over", async () => {
  const { here } = world({ watches: false });
  const ann = await enters(here);
  const ben = await joined(here, "B", { author: "ben" });

  ben.edit(edit("B1/x", "ben", [create("card")]));
  await hears(ann, "entry 1 is B1");

  const before = ann.heard.length;

  here.clock.pass(10 * minute);
  expect(ann.connection(), "nobody has looked yet").toBe("open");
  ben.edit(edit("B2/x", "ben", [set("card", "x", 1)]));
  await hears(ben, "B2 saved");
  expect(ann.heard.slice(before)).toEqual([passNeeded]);
  expect(ann.reason()).toBe(ReconnectReason.passNeeded);
  expect(ann.connection()).toBe("closed");
});

test("with a timer, a quiet page is asked once and then its connection ends", async () => {
  const { here } = world();
  const ann = await enters(here);
  const before = ann.heard.length;

  here.clock.pass(9 * minute);
  await becomes(() => ann.heard.slice(before), ["passWanted"]);
  here.clock.pass(minute);
  await becomes(() => ann.heard.slice(before), ["passWanted", passNeeded]);
  expect(ann.connection()).toBe("closed");
});

test("an edit that waits when its pass ends is neither saved nor refused, and is saved once later", async () => {
  const { here } = world({ watches: false });
  const iat = here.clock.now() / 1000;
  const ann = await enters(here, { iat, exp: iat + 4 });
  const ben = await joined(here, "B", { author: "ben" });
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ben.edit(edit("B1/x", "ben", [create("card")]));
  await becomes(() => here.batches.length, 1);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 1)]));
  await settle();
  here.clock.pass(4000);
  stored.resolve(undefined);
  await hears(ben, "B1 saved");
  await settle();
  expect(here.batches.at(-1)?.expectedHead).toBe(0);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "rights canView canEdit", passNeeded]);

  const again = await enters(here);

  again.edit(edit("A1/x", "ann", [set("card", "x", 1)]));
  await hears(again, "A1 saved");
  expect(here.batches).toHaveLength(2);
});

test("an edit that waits behind a refusal is not decided either when its pass has ended", async () => {
  const { here } = world({ watches: false });
  const iat = here.clock.now() / 1000;
  const ann = await enters(here, { iat, exp: iat + 4 });
  const ben = await joined(here, "B", { author: "ben" });
  const confirmed = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await confirmed.promise;

    return really();
  });
  ben.edit(edit("B1/x", "ben", [set("nothing", "x", 1)]));
  await becomes(here.questions, 1);
  ann.edit(edit("A1/x", "ann", [create("card")]));
  await settle();
  here.clock.pass(4000);
  confirmed.resolve(undefined);
  await hears(ben, "B1 refused objectMissing");
  await becomes(ann.connection, "closed");
  await settle();
  expect(here.batches).toEqual([]);
});

test("each new pass that is taken is answered with its rights, also when they are the same", async () => {
  const { here } = world();
  const ann = await enters(here);

  const renews = (claims: Claims = {}, key = secret) => {
    ann.say({ case: "newPass", value: { pass: passOf(here, claims, key) } });
  };

  renews();
  await becomes(() => ann.heard.slice(1), ["rights canView canEdit", "rights canView canEdit"]);
  renews({ scope: "view" });
  await becomes(() => ann.heard.at(-1), "rights canView");
  renews({}, otherSecret);
  await becomes(ann.connection, "closed");
  expect(ann.heard.at(-1)).toBe(passNeeded);

  const again = await enters(here);

  expect(again.heard.at(-1)).toBe("rights canView canEdit");
});

test.each(["view", "view suggest"])(
  "%s cannot edit, undo or end another person's run",
  async (scope) => {
    const { here } = world();
    const bot = await joined(here, "B", { author: "bot for ben" });
    const ann = await enters(here, { scope });

    bot.edit(asks("B1/x", "bot for ben", startRun("Plan")));
    await hears(bot, "B1 saved");
    ann.edit(edit("A1/x", "ann", [create("card")]));
    ann.edit(asks("A2/x", "ann", undoRun(1)));
    ann.edit(asks("A3/x", "ann", endRun(1, "stopped")));
    ann.edit(asks("A4/x", "ann", endRun(1)));
    await hears(ann, "A4 refused notAllowed");
    expect(ann.heard.filter((line) => line.includes("refused"))).toEqual(
      [1, 2, 3, 4].map((number) => `A${number} refused notAllowed`),
    );
    expect(here.batches).toHaveLength(1);
  },
);

test("decisions carry the signed position and rights together, even after leaving", async () => {
  const grants: Array<Grant> = [];

  const here = openWorld({
    passes: usual,
    openCore: () =>
      trappingCore((input) => {
        if (input.case === "decide" && input.value.access) {
          grants.push(...input.value.access.grants);
        }

        return false;
      }),
  });

  here.clients.set("A", "ann");
  const ann = await enters(here);
  ann.edit(edit("A1/x", "ann", [create("first")]));
  await hears(ann, "A1 saved");
  expect(grants).toMatchObject([
    { source: GrantSource.signed, passPosition: 0, can: { canEdit: true } },
  ]);
  const stored = Promise.withResolvers<undefined>();
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(edit("A2/x", "ann", [create("second")]));
  await becomes(() => here.batches.length, 2);
  ann.edit(edit("A3/x", "ann", [create("third")]));
  ann.say({
    case: "newPass",
    value: { pass: passOf(here, { position: 1, scope: "view suggest" }) },
  });
  await hears(ann, "rights canView canSuggest");
  ann.leaves();
  stored.resolve(undefined);
  await becomes(() => grants.length, 3);
  expect(grants[2]).toMatchObject({
    source: GrantSource.signed,
    passPosition: 1,
    can: { canEdit: false, canSuggest: true },
  });
  expect(here.batches).toHaveLength(2);
});

test("expiry while answering a saved retry frees the next edit and leaves other writers live", async () => {
  const debts = await import("../src/debts.ts");
  const costs: Array<ReturnType<typeof vi.fn<Cost>>> = [];
  const { newDebts } = debts;

  const accounts = vi.spyOn(debts, "newDebts").mockImplementation((...args) => {
    const book = newDebts(...args);

    return {
      open: (...given) => {
        const debtor = book.open(...given);

        if (given[0].id !== "ann") {
          return debtor;
        }

        return {
          ...debtor,
          charge: (bytes) => {
            const cost = vi.fn(debtor.charge(bytes));
            costs.push(cost);

            return cost;
          },
        };
      },
    };
  });

  const readersOpened = vi.spyOn(await import("../src/window.ts"), "openReader");
  const groups = vi.spyOn(await import("../src/groups.ts"), "takeGroup");
  onTestFinished(() => {
    accounts.mockRestore();
    readersOpened.mockRestore();
    groups.mockRestore();
  });
  const decisions: Array<Array<string>> = [];

  const here = openWorld({
    passes: { ...usual, watches: false },
    openCore: () =>
      trappingCore((input) => {
        if (input.case === "decide") {
          decisions.push(input.value.proposals.map(({ edit }) => `${edit.clientId}${edit.number}`));
        }

        return false;
      }),
  });

  here.clients.set("A", "ann");
  const expires = here.clock.now() + 4000;
  const ann = await enters(here, { exp: expires / 1000 });
  const ben = await joined(here, "B", { author: "ben" });
  const shares = accounts.mock.calls[0]?.[1];
  const opened = readersOpened.mock.results[0];

  if (opened?.type !== "return") {
    throw new Error("missing reader");
  }

  const reader = opened.value;
  const free = shares?.left("A");
  const answer = reader.answer;
  const forgotten = vi.spyOn(reader, "expectNoAnswer");
  vi.spyOn(reader, "answer").mockImplementation((value) => {
    if (value.editNumber === 1 && ann.heard.includes("A1 saved")) {
      here.clock.jump(expires);
    }

    answer(value);
  });
  const stored = Promise.withResolvers<undefined>();
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  const saved = edit("A1/x", "ann", [create("card")]);
  const next = edit("A2/x", "ann", [create("other")]);
  ann.edit(saved);
  await becomes(() => here.batches.length, 1);
  ann.edit(saved);
  ann.edit(next);
  ben.edit(edit("B1/x", "ben", [create("third")]));
  await settle();
  expect(shares?.left("A")).not.toEqual(free);
  stored.resolve(undefined);
  await becomes(ann.connection, "closed");
  await settle();
  expect(ann.reason()).toBe(ReconnectReason.passNeeded);
  expect(ben.connection()).toBe("open");
  await hears(ben, "B1 saved");
  expect(decisions).toEqual([["A1"], ["B1"]]);
  expect(
    groups.mock.results.flatMap((result) =>
      result.type === "return"
        ? [result.value.map(({ proposal: { edit } }) => `${edit.clientId}${edit.number}`)]
        : [],
    ),
  ).toContainEqual(["A1", "A2", "B1"]);
  expect(ann.heard.some((line) => line.startsWith("A2 "))).toBe(false);
  expect(forgotten).toHaveBeenCalledTimes(1);
  expect(costs.at(-1)?.mock.calls).toEqual([[0]]);
  expect(shares?.left("A")).toEqual(free);
  const back = await enters(here);
  back.edit(next);
  await hears(back, "A2 saved");
  await hears(ben, "entry 3 is A2");
});

test.each(["pong", "refusal", "passWanted"])(
  "a failed queued %s closes only its reader before the next rights note",
  async (first) => {
    const readers = vi.spyOn(await import("../src/window.ts"), "openReader");
    onTestFinished(() => {
      readers.mockRestore();
    });
    const { here } = world({ watches: false });
    const ann = await enters(here);
    const ben = await joined(here, "B", { author: "ben" });
    const opened = readers.mock.results[0];

    if (opened?.type !== "return") {
      throw new Error("missing reader");
    }

    const notes = vi.spyOn(opened.value, "note");
    ann.isDeaf(true);
    const places = usualWindows.bytes / leastMessageBytes;

    for (let i = 0; i < places && ann.heard.length + ann.marks.length < places; i += 1) {
      ann.say({ case: "ping", value: {} });
    }

    await settle();
    const before = ann.heard.length;
    expect(before + ann.marks.length).toBe(places);

    if (first === "pong") {
      ann.say({ case: "ping", value: {} });
    } else if (first === "passWanted") {
      opened.value.note("passWanted", () => ({ case: "passWanted", value: {} }));
    }

    ann.say({ case: "newPass", value: { pass: passOf(here, { scope: "view" }) } });
    await becomes(() => notes.mock.calls.at(-1)?.[0], "rights");

    if (first === "refusal") {
      opened.value.answerAfter(0, {
        clientId: "A",
        editNumber: 1,
        outcome: { case: "refused", value: { reason: RefusalReason.objectExists } },
      });
    }

    expect(ann.heard).toHaveLength(before);
    const [bytes] = ann.marks;

    if (!bytes) {
      throw new Error("missing mark");
    }

    ann.breaks();
    expect(() => ann.say({ case: "mark", value: { bytes } })).not.toThrow();
    await becomes(ann.connection, "closed");
    expect(here.problems.map(({ error }) => error.message)).toEqual([
      "a connection did not take a message",
    ]);
    expect(ben.connection()).toBe("open");
    ben.edit(edit("B1/x", "ben", [create("card")]));
    await hears(ben, "B1 saved");
  },
);

test("a smaller pass applies to waiting edits and preserves a saved retry", async () => {
  const { here } = world();
  const ann = await enters(here);
  const saved = edit("A1/x", "ann", [create("card")]);
  const waiting = edit("A2/x", "ann", [create("other")]);
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(saved);
  await becomes(() => here.batches.length, 1);
  ann.edit(waiting);
  ann.say({ case: "newPass", value: { pass: passOf(here, { scope: "view suggest" }) } });
  await hears(ann, "rights canView canSuggest");
  stored.resolve(undefined);
  await hears(ann, "A2 refused notAllowed");
  ann.edit(saved);
  await becomes(() => ann.heard.filter((line) => line === "A1 saved").length, 2);
  expect(here.batches).toHaveLength(1);
});

test("leaving does not turn a waiting edit into a trusted edit", async () => {
  const { here } = world();
  const ann = await enters(here, { scope: "view" });
  const ben = await joined(here, "B", { author: "ben" });
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ben.edit(edit("B1/x", "ben", [create("card")]));
  await becomes(() => here.batches.length, 1);
  ann.edit(edit("A1/x", "ann", [create("other")]));
  await settle();
  ann.leaves();
  ben.edit(edit("B2/x", "ben", [create("other")]));
  stored.resolve(undefined);
  await hears(ben, "B2 saved");
  expect(ben.heard).toContain("entry 2 is B2");
});

test("a signed agent cannot hold, drag without edit or finish another run", async () => {
  const { here } = world();
  const act = { sub: "bot", name: "Bot" };
  const bot = await enters(here, { act, scope: "view" });
  const ben = await joined(here, "B", { author: "planner for ben" });

  ben.edit(asks("B1/x", "planner for ben", startRun("Plan")));
  await hears(ben, "B1 saved");
  bot.edit(asks("A1/x", "bot for ann", startRun("Plan")));
  await hears(bot, "A1 refused notAllowed");
  bot.say({ case: "newPass", value: { pass: passOf(here, { act, scope: "view suggest" }) } });
  await hears(bot, "rights canView canSuggest");
  bot.edit(asks("A2/x", "bot for ann", startRun("Plan")));
  await hears(bot, "A2 saved");
  bot.say(dragOf(1));
  await passesMs(here, dragsMs);
  bot.edit(asks("A3/x", "bot 2/ann", endRun(1, "stopped")));
  bot.edit(asks("A4/x", "bot 2/ann", endRun(1, "failed")));
  await hears(bot, "A3 refused notAllowed");
  await hears(bot, "A4 refused notAllowed");
  bot.say({ case: "newPass", value: { pass: passOf(here, { act }) } });
  await hears(bot, "rights canView canEdit");
  bot.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  bot.edit(asks("A5/x", "bot 2/ann", endRun(2)));
  await hears(bot, "A5 saved");
  expect(bot.heard.filter((line) => line.startsWith("hold"))).toEqual([]);
  expect(ben.heard.filter((line) => line.includes("drag"))).toEqual([]);
  bot.say(dragOf(2));
  await hears(ben, "A drags card to 2");
});

test("a trusted agent needing approval cannot stop another person's run", async () => {
  const here = openWorld({ requireAgentApproval: true });
  const bot = await joined(here, "A", { author: "bot for ann" });
  const planner = await joined(here, "B", { author: "planner for ben" });

  planner.edit(asks("B1/x", "planner for ben", startRun("Plan")));
  await hears(planner, "B1 saved");
  bot.edit(asks("A1/x", "bot for ann", startRun("Plan")));
  await hears(bot, "A1 saved");
  bot.edit(asks("A2/x", "bot 2/ann", endRun(1, "stopped")));
  await hears(bot, "A2 refused notAllowed");
  planner.edit(asks("B2/x", "planner 1/ben", endRun(1)));
  await hears(planner, "B2 saved");
});

test.each([true, false])(
  "a trusted agent without a pass respects requireAgentApproval=%s",
  async (requireAgentApproval) => {
    const grants: Array<Grant | undefined> = [];

    const here = openWorld({
      requireAgentApproval,
      openCore: () =>
        trappingCore((input) => {
          if (input.case === "decide") {
            grants.push(input.value.access?.grants[0]);
          }

          return false;
        }),
    });

    const ann = await joined(here, "A");
    const bot = await joined(here, "B", { author: "bot for ann" });

    ann.edit(edit("A1/x", "ann", [create("card")]));
    await hears(ann, "A1 saved");
    bot.edit(asks("B1/x", "bot for ann", startRun("Plan")));
    await hears(bot, "B1 saved");
    expect(grants[0]).toBeUndefined();

    if (requireAgentApproval) {
      expect(grants[1]).toMatchObject({
        source: GrantSource.trusted,
        passPosition: 0,
        can: { canView: true, canSuggest: true, canEdit: false },
      });
    } else {
      expect(grants[1]).toBeUndefined();
    }

    bot.say(dragOf(1));
    await passesMs(here, dragsMs);
    bot.edit(edit("B2/x", "bot 2/ann", [set("card", "week", 1)]));
    const answer = requireAgentApproval ? "refused notAllowed" : "saved";

    await hears(bot, `B2 ${answer}`);
    bot.edit(asks("B3/x", "bot 2/ann", undoRun(2)));
    await hears(bot, `B3 ${answer}`);
    expect(ann.heard.includes("B drags card to 1")).toBe(!requireAgentApproval);
    expect(here.batches).toHaveLength(requireAgentApproval ? 2 : 4);
  },
);

test("required approval leaves an agent able to start but unable to edit or undo", async () => {
  const { here } = world({}, true);
  const bot = await enters(here, { act: { sub: "bot", name: "Bot" } });

  bot.edit(asks("A1/x", "bot for ann", startRun("Plan")));
  await hears(bot, "A1 saved");
  bot.edit(edit("A2/x", "bot 1/ann", [create("card")]));
  bot.edit(asks("A3/x", "bot 1/ann", undoRun(1)));
  await hears(bot, "A3 refused notAllowed");
  expect(bot.heard).toContain("A2 refused notAllowed");
  expect(bot.heard).toContain("rights canView canSuggest");
  expect(here.batches).toHaveLength(1);

  const ann = await enters(here, {}, "B");

  bot.say(dragOf(1));
  await passesMs(here, dragsMs);
  ann.edit(edit("B1/x", "ann", [create("card")]));
  await hears(ann, "B1 saved");
  expect(ann.heard.filter((line) => line.includes("drag"))).toEqual([]);
});

test("who may only look sends no drag and holds nothing, also what they held before", async () => {
  const { here } = world();
  const ben = await joined(here, "B", { author: "ben" });
  const bot = await joined(here, "C", { author: "bot for ben" });
  const ann = await enters(here);
  const hold = { grab: 1, objectIds: ["card"], over: false };

  ben.edit(edit("B1/x", "ben", [create("card")]));
  bot.edit(asks("C1/x", "bot for ben", startRun("Tidy up")));
  await hears(bot, "C1 saved");

  ann.say({ case: "hold", value: hold });
  await hears(ann, `hold 1 for ${holdMs - clockMarginMs}`);
  ann.say({ case: "newPass", value: { pass: passOf(here, { scope: "view" }) } });
  await becomes(() => ann.heard.at(-1), "rights canView");
  ann.say({ case: "hold", value: { ...hold, grab: 2 } });
  ann.say({
    case: "drag",
    value: {
      objectId: "card",
      fields: [{ name: "x", value: { kind: { case: "whole", value: 5 } } }],
      nextEdit: 1,
    },
  });
  await settle();
  expect(ann.heard.at(-1)).toBe("rights canView");
  expect(ben.heard.filter((line) => line.includes("drag"))).toEqual([]);
  bot.edit(edit("C2/x", "bot 2/ben", [set("card", "y", 1)]));
  await hears(bot, "C2 saved");
  expect(ann.connection()).toBe("open");
});

test("an edit that is with the journal when its pass ends is saved, and the page hears it under the next pass", async () => {
  const { here } = world({ watches: false });
  const iat = here.clock.now() / 1000;
  const ann = await enters(here, { iat, exp: iat + 4 });
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(edit("A1/x", "ann", [create("card")]));
  await becomes(() => here.batches.length, 1);
  here.clock.pass(4000);
  stored.resolve(undefined);
  await becomes(ann.connection, "closed");
  expect(ann.heard.at(-1)).toBe(passNeeded);

  const again = await enters(here);

  await hears(again, "entry 1 is A1");
  again.edit(edit("A1/x", "ann", [create("card")]));
  await hears(again, "A1 saved");
  expect(here.batches).toHaveLength(1);
});

test("an edit that waits while the page renews its pass is saved, and the old end changes nothing", async () => {
  const { here } = world();
  const iat = here.clock.now() / 1000;
  const ann = await enters(here, { iat, exp: iat + 4 });
  const ben = await joined(here, "B", { author: "ben" });
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ben.edit(edit("B1/x", "ben", [create("card")]));
  await becomes(() => here.batches.length, 1);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 1)]));
  ann.say({ case: "newPass", value: { pass: passOf(here) } });
  await becomes(() => ann.heard.filter((line) => line.startsWith("rights")).length, 2);
  here.clock.pass(4000);
  stored.resolve(undefined);
  await hears(ann, "A1 saved");
  expect(ann.connection()).toBe("open");
});

test("each tab of a person has the rights of its own pass", async () => {
  const { here } = world();
  const [one, other] = [await enters(here), await enters(here, {}, "B")];

  one.say({ case: "newPass", value: { pass: passOf(here, { scope: "view" }) } });
  await becomes(() => one.heard.at(-1), "rights canView");
  one.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  other.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  await hears(other, `hold 1 for ${holdMs - clockMarginMs}`);
  expect(one.heard.at(-1)).toBe("rights canView");
});

test.each([
  ["two new passes at once", 2, {}],
  ["a new pass for somebody else", 1, { sub: "ben" }],
  ["a new pass for an agent of the same person", 1, { act: { sub: "bot", name: "Bot" } }],
])("%s ends the connection", async (_name, times, claims) => {
  const { here } = world();
  const ann = await enters(here);
  const before = ann.heard.length;

  for (let time = 0; time < times; time += 1) {
    ann.say({ case: "newPass", value: { pass: passOf(here, claims) } });
  }

  await becomes(ann.connection, "closed");
  await settle();
  expect(ann.heard.slice(before)).toEqual([passNeeded]);
});

test("a new pass before the hello, and a second hello, end the connection", async () => {
  const { here, cost } = world();
  const early = newTab(here, null);

  early.say({ case: "newPass", value: { pass: passOf(here) } });
  await becomes(early.connection, "closed");
  expect(cost.claims).toBe(0);

  const ann = await enters(here);

  ann.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "A",
      historyId: "",
      position: 0,
      pass: passOf(here),
      page: pageOf("A"),
    },
  });
  await becomes(ann.connection, "closed");
});

test("a page that leaves while its pass is read opens nothing and leaves no timer", async () => {
  const { here, cost } = world();
  const ann = visits(here, passOf(here));

  ann.leaves();
  await settle();
  expect(cost).toEqual({ claims: 0, reads: 0, questions: 0 });
  expect(here.clock.sleeping()).toEqual([]);
});

test("a server that closes while a new pass is read says only that it closes", async () => {
  const { here } = world();
  const ann = await enters(here);
  const before = ann.heard.length;

  ann.say({ case: "newPass", value: { pass: passOf(here, {}, otherSecret) } });
  void here.rooms.stop();
  await settle();
  expect(ann.heard.slice(before)).toHaveLength(1);
  expect(ann.reason()).toBe(ReconnectReason.steppedDown);
  expect(here.clock.sleeping()).toEqual([]);
});

test.each([
  ["a planned stop", (here: World) => here.rooms.stop()],
  [
    "a room whose canvas was taken",
    async (here: World) => {
      await here.another();
      await passesMs(here, claims.everyMs);
    },
  ],
])("%s also ends a page whose pass is still read, and nothing opens again", async (_name, ends) => {
  const { here, cost } = world();
  const ann = await enters(here);
  const verify = crypto.subtle.verify.bind(crypto.subtle);
  const isRead = Promise.withResolvers<undefined>();
  let reading = 0;

  vi.spyOn(crypto.subtle, "verify").mockImplementation(async (...given) => {
    reading += 1;
    await isRead.promise;

    return verify(...given);
  });
  onTestFinished(() => {
    vi.restoreAllMocks();
  });

  const late = visits(here, passOf(here), "B");

  await becomes(() => reading, 1);
  await ends(here);
  await becomes(ann.connection, "closed");
  expect(late.heard).toEqual(["reconnect"]);
  expect(late.reason()).toBe(ReconnectReason.steppedDown);

  const { claims: before } = cost;

  isRead.resolve(undefined);
  await settle();
  expect(cost.claims - before).toBe(0);
  expect(here.rooms.state("canvas")).toBe("closed");
  expect(late.heard).toHaveLength(1);
});

function signsFor(here: World) {
  const asked: Array<Reached> = [];

  const tab = newTab(here, null, "canvas", async (at) => {
    asked.push(at);

    return passOf(here, at);
  });

  tab.say({
    case: "hello",
    value: {
      protocol: 7,
      clientId: "A",
      historyId: "",
      position: 0,
      pass: "not read",
      page: pageOf("A"),
    },
  });

  return { tab, asked };
}

test("a host that signs itself renews the pass, and the page is never asked", async () => {
  const { here } = world();
  const { tab, asked } = signsFor(here);

  await hears(tab, "rights canView canEdit");
  expect(tab.heard[0]).toBe("welcome ann as A at 0");
  tab.edit(edit("A1/x", "ann", [create("card")]));
  await hears(tab, "A1 saved");

  for (const passes of [2, 3]) {
    await passesMs(here, 9 * minute);
    await becomes(() => tab.heard.filter((line) => line.startsWith("rights")).length, passes);
  }

  expect(asked).toEqual([
    { history: "history", position: 0 },
    { history: "history", position: 1 },
    { history: "history", position: 1 },
  ]);
  expect(tab.heard).not.toContain("passWanted");
  expect(tab.connection()).toBe("open");
});

const dragOf = (x: number) =>
  ({
    case: "drag",
    value: {
      ...{ objectId: "card", nextEdit: 1 },
      fields: [{ name: "x", value: { kind: { case: "whole", value: x } } }],
    },
  }) as const;

test("the waiting edit of a page that left is not decided after the end of its pass", async () => {
  const { here } = world();
  const iat = here.clock.now() / 1000;
  const ann = await enters(here, { iat, exp: iat + 4 });
  const ben = await joined(here, "B", { author: "ben" });
  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ben.edit(edit("B1/x", "ben", [create("card")]));
  await becomes(() => here.batches.length, 1);
  ann.edit(edit("A1/x", "ann", [set("card", "x", 1)]));
  await settle();
  ann.leaves();
  here.clock.pass(4000);
  stored.resolve(undefined);
  await hears(ben, "B1 saved");
  await settle();
  expect(here.batches).toHaveLength(1);

  const again = await enters(here);

  again.edit(edit("A1/x", "ann", [set("card", "x", 1)]));
  await hears(again, "A1 saved");
});

test("an edit that waits for a look into the log is not decided after the end of its pass", async () => {
  const { here } = world({ watches: false });
  const ben = await joined(here, "B", { author: "ben" });

  ben.edit(edit("B1/x", "ben", [create("card")]));
  await hears(ben, "B1 saved");
  await here.another();
  ben.edit(edit("B2/x", "ben", [create("late")]));
  await hears(ben, "reconnect");

  const looked = Promise.withResolvers<undefined>();

  here.finds(async (really) => {
    await looked.promise;

    return really();
  });

  const iat = here.clock.now() / 1000;
  const [ann, before] = [await enters(here, { iat, exp: iat + 4 }), here.batches.length];
  const looks = here.looks.length;

  ann.edit(edit("A1/x", "ann", [set("card", "x", 1)]));
  await becomes(() => here.looks.length, looks + 1);
  here.clock.pass(4000);
  looked.resolve(undefined);
  await becomes(ann.connection, "closed");
  await settle();
  expect(ann.heard.at(-1)).toBe(passNeeded);
  expect(here.batches).toHaveLength(before);

  const again = await enters(here);

  again.edit(edit("A1/x", "ann", [set("card", "x", 1)]));
  await hears(again, "A1 saved");
});

test("a pass ends with a second drop waiting, and the mark waits for the first drop", async () => {
  const { here } = world();
  const iat = here.clock.now() / 1000;
  const ann = await enters(here, { iat, exp: iat + 4 });
  const ben = await joined(here, "B", { author: "ben" });
  const stored = Promise.withResolvers<undefined>();

  onTestFinished(() => stored.resolve(undefined));
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.say(dragOf(7));
  ann.edit(edit("A1/x", "ann", [create("card", { x: 7 })]));
  ann.say({ case: "drag", value: { objectId: "card", fields: [], nextEdit: 2 } });
  await becomes(() => here.batches.length, 1);
  ann.say({ case: "drag", value: { ...dragOf(9).value, nextEdit: 2 } });
  await passesMs(here, 2 * dragsMs);
  expect(ben.heard.splice(1)).toEqual(["A drags card to 7", "A drags card to 9"]);
  ann.edit(edit("A2/x", "ann", [set("card", "x", 9)]));
  ann.say({ case: "drag", value: { objectId: "card", fields: [], nextEdit: 3 } });
  await settle();
  here.clock.pass(4000);
  await becomes(ann.connection, "closed");
  await passesMs(here, 2 * dragsMs);
  expect(ben.heard.slice(1), "the first drop has no answer").toEqual([]);
  stored.resolve(undefined);
  await hears(ben, "entry 1 is A1");
  await passesMs(here, 2 * dragsMs);
  expect(ben.heard.slice(1)).toEqual(["entry 1 is A1", "A ends its drag of card"]);
  expect(here.batches).toHaveLength(1);
});

test("a pass ends with a second copy of the drop waiting, and the mark waits for the first copy", async () => {
  const { here } = world();
  const ann = await enters(here);
  const ben = await joined(here, "B", { author: "ben" });
  const stored = Promise.withResolvers<undefined>();
  const drop = edit("A1/x", "ann", [create("card", { x: 7 })]);

  onTestFinished(() => stored.resolve(undefined));
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.say(dragOf(7));
  ann.edit(drop);
  ann.say({ case: "drag", value: { objectId: "card", fields: [], nextEdit: 2 } });
  await becomes(() => here.batches.length, 1);
  await passesMs(here, 2 * dragsMs);
  expect(ben.heard.splice(1)).toEqual(["A drags card to 7"]);
  ann.leaves();

  const iat = Math.floor(here.clock.now() / 1000);
  const again = await enters(here, { iat, exp: iat + 4 });

  again.edit(drop);
  await settle();
  here.clock.pass(4000);
  await becomes(again.connection, "closed");
  await passesMs(here, 2 * dragsMs);
  expect(ben.heard.slice(1), "the first copy has no answer").toEqual([]);
  stored.resolve(undefined);
  await hears(ben, "entry 1 is A1");
  await passesMs(here, 2 * dragsMs);
  expect(ben.heard.slice(1)).toEqual(["entry 1 is A1"]);
  expect(here.batches).toHaveLength(1);
});

async function secondCopyForgotten(agent: "before the drop" | "on the next server") {
  const { here } = world();
  const ann = await enters(here);
  const bot = await joined(here, "B", { author: "bot for ben" });
  const ben = await joined(here, "C", { author: "ben" });
  const first = Promise.withResolvers<undefined>();
  const group = Promise.withResolvers<undefined>();
  const drop = edit("A2/x", "ann", [set("card", "x", 5)]);

  onTestFinished(() => {
    first.resolve(undefined);
    group.resolve(undefined);
  });
  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");
  bot.edit(asks("B1/x", "bot for ben", startRun("Tidy up")));
  await hears(bot, "B1 saved");
  ann.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  await hears(ann, `hold 1 for ${holdMs - clockMarginMs}`);
  here.answer(async (batch, really) => {
    await (batch.expectedHead === 2 ? first : group).promise;

    return batch.entries.length > 1 ? { tag: "failed", reason: "too_large" } : really(batch);
  });
  ben.edit(edit("C1/x", "ben", [create("other")]));
  await becomes(() => here.batches.length, 3);

  if (agent === "before the drop") {
    bot.edit(edit("B2/x", "bot 2/ben", [set("card", "y", 1)]));
  }

  ben.edit(edit("C2/x", "ben", [set("other", "x", 1)]));
  ann.edit(drop);
  ann.say({ case: "hold", value: { grab: 1, objectIds: [], over: true } });
  first.resolve(undefined);
  await becomes(() => here.batches.length, 4);
  expect(here.batches[3]?.entries, "the other person's edit and the drop").toHaveLength(2);
  ann.leaves();

  const iat = Math.floor(here.clock.now() / 1000);
  const again = await enters(here, { iat, exp: iat + 4 });

  again.edit(drop);
  await settle();
  here.clock.pass(4000);
  await becomes(again.connection, "closed");
  expect(again.reason()).toBe(ReconnectReason.passNeeded);
  expect(here.batches, "the first copy is still being stored").toHaveLength(4);

  return { here, bot, goOn: () => group.resolve(undefined) };
}

const linesOf = ({ heard }: Tab, start: string) => heard.filter((line) => line.startsWith(start));

test("the hold keeps an agent out when the pass of the second copy ends", async () => {
  const { bot, goOn } = await secondCopyForgotten("before the drop");

  expect(linesOf(bot, "B2 ")).toEqual([]);
  goOn();
  await becomes(() => bot.heard.some((line) => line.endsWith(" is A2")), true);
  await becomes(() => linesOf(bot, "B2 ").length, 1);
  expect(linesOf(bot, "B2 ")).toEqual([`B2 refused held: card by ann for ${releasedMs}`]);
  expect(linesOf(bot, "entry ").slice(-2)).toEqual(["entry 4 is C2", "entry 5 is A2"]);
});

test("the next server waits for the drop when the pass of the second copy ends", async () => {
  const { here, goOn } = await secondCopyForgotten("on the next server");
  const stopping = here.rooms.stop();

  goOn();
  await stopping;
  expect(here.batches, "the drop was not decided").toHaveLength(4);

  const rooms = openRooms(here.host("the next server"), here.out);

  onTestFinished(() => rooms.stop());

  const next = { ...here, rooms };
  const bot = await joined(next, "D", { author: "bot for ben" });

  bot.edit(edit("D1/x", "bot 2/ben", [set("card", "y", 1)]));
  await settle();
  expect(linesOf(bot, "D1 "), "the drop can still come").toEqual([]);

  const back = await enters(next);

  back.edit(edit("A2/x", "ann", [set("card", "x", 5)]));
  await hears(back, "A2 saved");
  expect(back.savedAt).toEqual(["A2 at 4"]);
  expect(linesOf(bot, "D1 ")).toEqual([]);
  await passesMs(next, claims.lastsMs + clockMarginMs);
  await hears(bot, "D1 saved");
  expect(bot.savedAt).toEqual(["D1 at 5"]);
});

test("a smaller pass ends the drag that the others see", async () => {
  const { here } = world();
  const ben = await joined(here, "B", { author: "ben" });
  const ann = await enters(here);

  ann.say(dragOf(1));
  await becomes(() => ben.heard.length, 2);
  ann.say(dragOf(2));
  ann.say({ case: "newPass", value: { pass: passOf(here, { scope: "view" }) } });
  await becomes(() => ann.heard.at(-1), "rights canView");
  await passesMs(here, 1000);
  expect(ben.heard).toEqual([
    "welcome ben as B at 0",
    "A drags card to 1",
    "A ends its drag of card",
  ]);
});

test("without a timer, a hold and a drag end with the pass, also when their page is quiet", async () => {
  const { here } = world({ watches: false });
  const iat = here.clock.now() / 1000;
  const ben = await joined(here, "B", { author: "ben" });
  const bot = await joined(here, "C", { author: "bot for ben" });

  ben.edit(edit("B1/x", "ben", [create("card")]));
  bot.edit(asks("C1/x", "bot for ben", startRun("Tidy up")));
  await hears(bot, "C1 saved");

  const ann = await enters(here, { iat, exp: iat + 3 });

  ann.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  await hears(ann, `hold 1 for ${holdMs - clockMarginMs}`);
  here.clock.pass(3000);
  bot.edit(edit("C2/x", "bot 2/ben", [set("card", "y", 1)]));
  await hears(bot, "C2 saved");
  expect(ann.connection()).toBe("closed");
});

test("a page that still joins when its pass is half over is asked for a new one", async () => {
  const known = Promise.withResolvers<boolean>();
  let questions = 0;

  const here = openWorld({
    passes: usual,
    clients: {
      knows: () => {
        questions += 1;

        return known.promise;
      },
      remember: async () => {},
    },
  });

  const iat = here.clock.now() / 1000;
  const ann = visits(here, passOf(here, { iat, exp: iat + 8 }));

  await becomes(() => questions, 1);
  here.clock.pass(joinAnswerMs - 1);
  await settle();
  known.resolve(true);
  await hears(ann, "passWanted");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "rights canView canEdit", "passWanted"]);
});

test("strangers with invented names fill only their own places, and nobody who is at work notices", async () => {
  const { here, cost } = world();
  const ann = await enters(here);
  const before = cost.claims;

  const silent = Array.from({ length: strangers.most }, (_, at) =>
    newTab(here, null, at % 2 === 0 ? "canvas" : `invented ${at}`),
  );

  const late = visits(here, passOf(here), "B");

  await becomes(late.connection, "closed");
  expect(late.reason()).toBe(ReconnectReason.full);

  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");

  here.clock.pass(strangers.helloMs);
  await becomes(() => silent.every((tab) => tab.connection() === "closed"), true);
  await hears(visits(here, passOf(here), "B"), "welcome ann as B at 1");
  expect(cost.claims - before).toBe(0);
});

test("a stranger who leaves, is refused or gets in gives the place back", async () => {
  const { here } = world();

  for (let time = 0; time < 3; time += 1) {
    const silent = Array.from({ length: strangers.most - 2 }, () => newTab(here, null));
    const bad = visits(here, "wrong", "B");

    await becomes(bad.connection, "closed");
    await enters(here, {}, `C${time}`);
    await enters(here, {}, `D${time}`);

    for (const tab of silent) {
      tab.leaves();
    }
  }
});

test.each(strangeNames)("the operator hears of a stranger with %s", async (_, name, shown) => {
  const { here, cost } = world();
  const tab = newTab(here, null, name);

  tab.say({
    case: "hello",
    value: {
      ...{ protocol: 7, clientId: "", historyId: "", position: 0, pass: "wrong" },
      page: pageOf(""),
    },
  });
  await becomes(tab.connection, "closed");
  await becomes(() => here.problems.map(({ canvas }) => canvas), [shown]);
  expect(cost.claims).toBe(0);
});

test("strangers whose connections take no message give their places back, and the log stays short", async () => {
  const { here } = world();
  const long = "x".repeat(500);
  let closed = 0;

  const deaf = () =>
    here.rooms.join(long, {
      send: () => {
        throw new Error("the socket is gone");
      },
      close: () => {
        closed += 1;
      },
    });

  for (let at = 0; at < strangers.most; at += 1) {
    deaf();
  }

  deaf();
  await becomes(() => closed, 1);
  expect(here.problems.map(({ canvas }) => canvas)).toEqual([`${"x".repeat(64)}…`]);
  here.clock.pass(strangers.helloMs);
  await becomes(() => closed, strangers.most + 1);
  await enters(here);
});

test("a room that ends gives the places of strangers back before it tells the operator", async () => {
  const events: Array<string> = [];

  const here = openWorld({
    passes: usual,
    report: () => {
      events.push("told");
    },
  });

  here.rooms.join("canvas", {
    send: () => {
      throw new Error("the socket is gone");
    },
    close: () => {
      events.push("closed");
    },
  });
  await settle();
  await here.rooms.stop();
  expect(events).toEqual(["closed", "told"]);
});

test("a room that reads passes with a bad secret does not start", () => {
  // @ts-expect-error The type wants one secret, and a program without types can still give none.
  expect(() => world({ secrets: [] })).toThrow("needs at least one secret");
  expect(() => world({ secrets: ["x".repeat(31)] })).toThrow("needs at least 32");
});

test.each([
  ["a", "b"],
  ["é", ""],
])(
  "the server does not wait for a stranger whose canvas has a longer name than a pass",
  async (sign, more) => {
    const { here } = world();
    const longest = sign.repeat(512 / Buffer.byteLength(sign));
    const waits = newTab(here, null, longest);
    const goes = newTab(here, null, `${longest}${more === "" ? sign : more}`);

    await settle();
    expect([waits.connection(), goes.connection()]).toEqual(["open", "closed"]);
    expect(here.problems).toEqual([]);
  },
);

test("strangers who name a canvas do not take the places of those who wait for it", async () => {
  const { here } = world();
  const silent = Array.from({ length: usualMemory.connections }, () => newTab(here, null));

  await enters(here);
  expect(silent.every((tab) => tab.connection() === "open")).toBe(true);
});

test("a page whose pass is half over while its canvas still opens is asked for a new one", async () => {
  const { here } = world();
  const claimed = Promise.withResolvers<undefined>();
  let claims = 0;

  here.beforeClaim(async () => {
    claims += 1;
    await claimed.promise;
  });

  const iat = here.clock.now() / 1000;
  const ann = visits(here, passOf(here, { iat, exp: iat + 8 }));

  await becomes(() => claims, 1);
  here.clock.pass(4000);
  await settle();
  claimed.resolve(undefined);
  await hears(ann, "passWanted");
  await settle();
  expect(ann.heard).toEqual(["welcome ann as A at 0", "rights canView canEdit", "passWanted"]);
});

test("a server with agents opens to no network", () => {
  expect(() => openWorld({ passes: { ...usual, reach: "network" } })).toThrow(
    "could start again with an old pass (S13, #47)",
  );
});

test("on a network, a good pass of an agent opens nothing, and the same person comes in", async () => {
  const { here, cost } = world({ reach: "network_without_agents" });
  const act = { sub: "bot", name: "Bot" };
  const agent = visits(here, passOf(here, { act }));

  await becomes(agent.connection, "closed");
  expect(agent.heard).toEqual([passNeeded]);
  expect(cost).toEqual({ claims: 0, reads: 0, questions: 0 });
  expect(here.problems.map(({ error }) => error.message)).toEqual([
    "a page needs a new pass: agent",
  ]);

  const ann = await enters(here);

  ann.edit(edit("A1/x", "ann", [create("lamp")]));
  await hears(ann, "A1 saved");
  ann.say({ case: "newPass", value: { pass: passOf(here, { act, position: 1 }) } });
  await becomes(ann.connection, "closed");
});

test("on a network, nobody starts a run, and the host cannot vouch for anybody", async () => {
  let starts = 0;

  const here = openWorld({
    passes: { ...usual, reach: "network_without_agents" },
    clients: { knows: async () => true, remember: async () => {} },
    openCore: async () => {
      const core = await newCore();

      return {
        ...core,
        step: (bytes) => {
          const input = decodeCoreInput(bytes);

          if (input.ok && input.value.kind.case === "decide") {
            starts += input.value.kind.value.proposals.filter(({ edit }) => edit.request).length;
          }

          return core.step(bytes);
        },
      };
    },
  });

  const ann = await enters(here);

  ann.edit(asks("A1/x", "ann", startRun()));
  await hears(ann, "A1 refused unknownKind");
  ann.edit(edit("A2/x", "ann", [create("lamp")]));
  await hears(ann, "A2 saved");
  expect(starts, "starts that reached the core").toBe(0);
  expect((await here.rooms.reached("canvas")).position).toBe(1);

  const silent = { send: () => {}, close: () => {} };

  for (const known of [{ sender: { id: "ann" } }, { getPass: async () => passOf(here) }]) {
    expect(() => here.rooms.join("canvas", { ...silent, ...known })).toThrow("its own pass");
  }
});

const removal = {
  personId: "ben",
  by: "owner",
  endsRuns: true,
  requestId: new Uint8Array(16).fill(7),
};

const removes = (here: World, person = "ben", canvas = "canvas") =>
  here.rooms.endAccess(canvas, { ...removal, personId: person });

const ben = { sub: "ben", name: "Ben" };
const bot = { ...ben, act: { sub: "planner", name: "Planner" } };

test("whoever is removed is out at once with their agents, also when they are quiet, and the others go on", async () => {
  const { here } = world({ watches: false });
  const ann = await enters(here);
  const tabs = [await enters(here, ben, "B"), await enters(here, bot, "C")];
  const other = await enters(here, { sub: "bo", act: { sub: "ben", name: "Ben" } }, "D");

  const removed = removes(here);
  expect(await removed).toEqual({ tag: "stored", history: "history", position: 1 });

  expect(tabs.map((tab) => tab.connection())).toEqual(["closed", "closed"]);
  expect(tabs.map((tab) => tab.reason())).toEqual([
    ReconnectReason.passNeeded,
    ReconnectReason.passNeeded,
  ]);

  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");
  await hears(other, "entry 2 is A1");
  expect(tabs.flatMap(({ heard }) => heard).filter((line) => line.includes("A1"))).toEqual([]);
});

test("whoever is removed while their page still joins does not get in", async () => {
  const { here } = world();
  const claimed = Promise.withResolvers<undefined>();
  let claims = 0;

  here.beforeClaim(async () => {
    claims += 1;
    await claimed.promise;
  });

  const waits = visits(here, passOf(here, ben), "B");

  await becomes(() => claims, 1);

  const comes = visits(here, passOf(here, ben), "C");
  here.out.shut("canvas", "ben");

  expect(waits.connection()).toBe("closed");
  await becomes(comes.connection, "closed");
  claimed.resolve(undefined);
  await settle();
  expect([waits.heard, comes.heard]).toEqual([[passNeeded], [passNeeded]]);
});

test("a room that opens again and a new pass let nobody in who was removed, and it costs no claim", async () => {
  const { here, cost } = world();
  const ann = await enters(here);

  here.out.shut("canvas", "ben");
  await here.another();
  ann.edit(edit("A1/x", "ann", [create("card")]));
  await becomes(ann.connection, "closed");
  await becomes(() => here.rooms.state("canvas"), "closed");

  const before = cost.claims;
  const again = visits(here, passOf(here, ben), "B");

  await becomes(again.connection, "closed");
  expect(again.heard).toEqual([passNeeded]);
  expect(cost.claims).toBe(before);
  await enters(here);
  await becomes(visits(here, passOf(here, bot), "C").connection, "closed");
});

test("who was removed comes in again an hour and a minute after the last call", async () => {
  const { here } = world();
  const [first, all] = [30 * minute, 61 * minute];

  here.out.shut("canvas", "ben");
  here.clock.jump(here.clock.now() + first);
  here.out.shut("canvas", "ben");
  here.clock.jump(here.clock.now() + all - 1);
  await becomes(visits(here, passOf(here, ben), "B").connection, "closed");
  here.clock.jump(here.clock.now() + 1);
  await enters(here, ben, "B");
});

test.each([
  ["goes back before a second call", -30, "ben", 62],
  ["is far ahead while somebody else is removed", 62, "bo", -61],
])(
  "an old pass does not let a removed person in when the clock %s",
  async (_, first, removed, second) => {
    const { here } = world();
    const pass = passOf(here, { ...ben, exp: Math.floor(here.clock.now() / 1000) + 3600 });

    here.out.shut("canvas", "ben");

    here.clock.jump(here.clock.now() + first * minute);
    here.out.shut("canvas", removed);
    here.clock.jump(here.clock.now() + second * minute);
    await becomes(visits(here, pass, "B").connection, "closed");
  },
);

test("nobody is out whom nobody removed, whatever the clock says", () => {
  const { here } = world();

  here.clock.jump(-1);
  expect(here.out.has("canvas", "ben")).toBe(false);
});

test("one connection that fails does not keep the others from being asked", () => {
  const { here } = world();
  const asked: Array<number> = [];

  for (const number of [1, 2, 3]) {
    here.out.watch("canvas", () => {
      asked.push(number);

      if (number === 1) {
        throw new Error("the report failed");
      }
    });
  }

  expect(() => {
    here.out.shut("canvas", "ben");
  }).toThrow("were not all asked");
  expect(asked).toEqual([1, 2, 3]);
});

test("a connection that the room closed is not kept, also when its host never says that it is gone", async () => {
  let watched = 0;
  const { here } = world();
  const real = newOut(here.clock);

  const rooms = openRooms(here.host("the next server"), {
    ...real,
    watch: (...asked) => {
      const stop = real.watch(...asked);

      watched += 1;

      return () => {
        watched -= 1;
        stop();
      };
    },
  });

  onTestFinished(() => rooms.stop());

  const tab = visits({ ...here, rooms }, passOf(here, ben), "B");

  await becomes(() => tab.heard.length, 2);
  expect(watched).toBe(1);
  real.shut("canvas", "ben");
  expect([tab.connection(), watched]).toEqual(["closed", 0]);
});

test("whoever is removed stays out when the canvas leaves the memory and opens again", async () => {
  const { here } = world({ watches: false });
  const tab = await enters(here, ben, "B");

  await passesMs(here, 1000);
  await removes(here);
  expect(tab.connection()).toBe("closed");
  await passesMs(here, unusedMs);
  await becomes(() => here.rooms.state("canvas"), "closed");

  const again = visits(
    here,
    passOf(here, { ...ben, iat: Math.floor(here.clock.now() / 1000) - 120 }),
    "B",
  );

  await becomes(again.connection, "closed");
  expect(again.reason()).toBe(ReconnectReason.passNeeded);
});

test("a removal is for one canvas", async () => {
  const { here } = world();
  const tab = await enters(here, ben, "B");

  expect(await removes(here, "ben", "other")).toEqual({
    tag: "stored",
    history: "history",
    position: 1,
  });
  expect((await here.rooms.door("other")).endedAt("ben")).toBe(1);
  tab.edit(edit("B1/x", "ben", [create("card")]));
  await hears(tab, "B1 saved");
});

test("the call does not throw when the canvas does not open", async () => {
  const { here } = world();

  here.beforeClaim(async () => {
    throw new Error("the database is gone");
  });

  let removed: unknown;

  void removes(here).then((result) => {
    removed = result.tag;
  });
  await becomes(() => {
    here.clock.pass(1000);

    return removed;
  }, "not_yet");
});

test("S9: a removal waits for the sent edit and saves no waiting edit", async () => {
  const { here } = world({ watches: false });
  const tab = await enters(here, ben, "B");
  const agent = await enters(here, bot, "C");
  const reply = Promise.withResolvers<void>();

  here.answer(async (batch, really) => {
    const result = await really(batch);

    if (batch.expectedHead === 0) {
      await reply.promise;
    }

    return result;
  });

  tab.edit(edit("B1/x", "ben", [create("first")]));
  await becomes(() => here.batches.length, 1);
  tab.edit(edit("B2/y", "ben", [create("waiting")]));
  const removed = removes(here);
  agent.edit(asks("C1/z", "planner for ben", startRun()));
  await settle();
  expect(here.batches).toHaveLength(1);
  expect(tab.connection()).toBe("open");
  expect(tab.savedAt).toEqual([]);
  reply.resolve();
  expect(await removed).toEqual({ tag: "stored", history: "history", position: 2 });
  expect(tab.savedAt).toEqual(["B1 at 1"]);
  expect(tab.heard.slice(-2)).toEqual(["B1 saved", "reconnect"]);
  expect(tab.heard.some((line) => line.includes("B2") || line.startsWith("entry"))).toBe(false);
  expect([tab.connection(), agent.connection()]).toEqual(["closed", "closed"]);
  expect(here.batches).toHaveLength(2);
});

test("S16: a sleeping tab and its agent cannot return with old passes after restart", async () => {
  const { here } = world({ watches: false });
  const tab = await enters(here, ben, "B");
  const agent = await enters(here, bot, "C");
  const saved = { tag: "stored", history: "history", position: 1 };
  expect(await removes(here)).toEqual(saved);
  expect([tab.connection(), agent.connection()]).toEqual(["closed", "closed"]);
  await here.rooms.reopen("canvas");
  await becomes(visits(here, passOf(here, ben), "B").connection, "closed");
  await becomes(visits(here, passOf(here, bot), "C").connection, "closed");
  const fresh = await enters(here, { ...ben, position: 1 }, "B");
  expect(await removes(here)).toEqual(saved);
  expect(fresh.connection()).toBe("open");
  fresh.edit(edit("B1/x", "ben", [create("card")]));
  await hears(fresh, "B1 saved");
  expect(fresh.savedAt).toEqual(["B1 at 2"]);
});

test("S3: a removal on another server waits for the old owner to go quiet", async () => {
  const { here } = world({ watches: false });
  const old = await enters(here, ben, "B");
  const second = openRooms(here.host("second"));
  onTestFinished(() => second.stop());
  let returned = false;

  const result = second.endAccess("canvas", removal, "owner_unreachable").then((answer) => {
    returned = true;

    return answer;
  });

  await becomes(() => here.batches.length, 1);
  await settle();
  await passesMs(here, claims.lastsMs + clockMarginMs - 1);
  expect(returned).toBe(false);
  await passesMs(here, 1);
  expect(await result).toEqual({ tag: "stored", history: "history", position: 1 });
  await becomes(old.connection, "closed");
  const again = visits({ ...here, rooms: second }, passOf(here, ben), "B");
  await becomes(again.connection, "closed");
  expect(again.reason()).toBe(ReconnectReason.passNeeded);
});

test.each([false, true])(
  "S3, S4, S5: a sleeping visitor recovers a late edit after takeover, stored before removal: %s",
  async (saved) => {
    const { here } = world({ watches: false });
    const old = await enters(here, ben, "B");
    const agent = await enters(here, bot, "C");
    old.isDeaf(true);
    agent.isDeaf(true);
    const held = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const answered = Promise.withResolvers<string>();
    onTestFinished(() => release.resolve());
    let first = true;
    here.answer(async (batch, really) => {
      if (!first) {
        return really(batch);
      }

      first = false;
      const stored = saved ? await really(batch) : undefined;
      held.resolve();
      await release.promise;
      const outcome = stored ?? (await really(batch));
      answered.resolve(outcome.tag);

      return outcome;
    });
    const work = edit("B1/x", "ben", [create("in flight")]);
    old.edit(work);
    await held.promise;
    const second = openRooms(here.host("second"));
    onTestFinished(() => second.stop());
    const there = { ...here, rooms: second };
    const result = second.endAccess("canvas", removal, "owner_unreachable");
    await becomes(() => here.batches.length, 2);
    await settle();
    await passesMs(here, claims.lastsMs + clockMarginMs);
    const position = saved ? 2 : 1;
    expect(await result).toEqual({ tag: "stored", history: "history", position });
    expect([old.connection(), agent.connection()]).toEqual(["closed", "closed"]);
    const before = [old.bytes(), agent.bytes()];
    release.resolve();
    expect(await answered.promise).toBe(saved ? "stored" : "fenced");
    const ann = await enters(there, { position });
    ann.edit(edit("A1/y", "ann", [create("after removal")]));
    await hears(ann, "A1 saved");
    expect(ann.savedAt).toEqual([`A1 at ${position + 1}`]);
    await settle();
    expect([old.bytes(), agent.bytes()]).toEqual(before);
    expect(old.savedAt).toEqual([]);
    const back = await enters(there, { ...ben, position }, "B");
    const { number, digest, madeIn, madeAt, random } = named(work.edit);
    back.say({ case: "question", value: { editNumber: number, digest, madeIn, madeAt, random } });
    await hears(back, saved ? "found 1 at 1" : "found 1 not up to 2");
    expect(here.batches).toHaveLength(3);
  },
);

test("S4: a suspended owner wakes after removal in another process", async () => {
  const { here } = world({ watches: false });
  const tab = await enters(here, ben, "B");
  const agent = await enters(here, bot, "C");
  const ann = await enters(here);
  const held = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  here.answer(async (batch, really) => {
    const saved = await really(batch);
    held.resolve();
    await release.promise;

    return saved;
  });
  ann.edit(edit("A1/x", "ann", [create("before removal")]));
  await held.promise;
  const before = [...tab.heard];
  const prior = [...agent.heard];
  const start = performance.now();

  const answer = execFileSync(
    process.execPath,
    [
      join(import.meta.dirname, "takeover.ts"),
      here.database.location() ?? expect.fail("missing journal"),
      String(here.clock.now()),
    ],
    { encoding: "utf8", timeout: 20_000 },
  );

  here.clock.jump(here.clock.now() + Math.floor(performance.now() - start));
  expect(answer).toBe("history:2");
  release.resolve();
  tab.edit(edit("B1/y", "ben", [create("too late")]));
  await becomes(tab.connection, "closed");
  await becomes(agent.connection, "closed");
  expect(tab.heard.slice(before.length)).toEqual(["reconnect"]);
  expect(agent.heard.slice(prior.length)).toEqual(["reconnect"]);
  expect(here.database.prepare("SELECT position FROM entry ORDER BY position").all()).toEqual([
    { position: 1 },
    { position: 2 },
  ]);
  const stale = visits(here, passOf(here, ben), "B");
  await becomes(stale.connection, "closed");
  expect(stale.reason()).toBe(ReconnectReason.passNeeded);
}, 30_000);

test("S9: a removal between decision and send drops the unsent group", async () => {
  let beforeSend: (() => void) | undefined;
  let ids = 0;

  const here = openWorld({
    passes: usual,
    clients: { knows: async () => true, remember: async () => {} },
    newId: () => {
      beforeSend?.();

      return `batch-${++ids}`;
    },
  });

  const tab = await enters(here, ben, "B");
  const answer = Promise.withResolvers<Awaited<ReturnType<typeof removes>>>();
  beforeSend = () => {
    beforeSend = undefined;
    answer.resolve(removes(here));
  };

  tab.edit(edit("B1/x", "ben", [create("never sent")]));
  expect(await answer.promise).toEqual({ tag: "stored", history: "history", position: 1 });
  expect(here.batches.map(({ edits }) => edits)).toEqual([[]]);
  expect(tab.heard.some((line) => line.includes("B1"))).toBe(false);
  expect(tab.connection()).toBe("closed");
});

test("S3: a retry after takeover waits even when the entry is already there", async () => {
  const { here } = world();
  const stored = await removes(here);
  expect(stored.tag).toBe("stored");
  const second = openRooms(here.host("second"));
  onTestFinished(() => second.stop());
  let returned = false;

  const retry = second.endAccess("canvas", removal, "owner_unreachable").then((result) => {
    returned = true;

    return result;
  });

  await becomes(() => here.questions(), 1);
  await becomes(() => second.state("canvas"), "serving");
  await passesMs(here, claims.lastsMs + clockMarginMs - 1);
  expect(returned).toBe(false);
  await passesMs(here, 1);
  expect(await retry).toEqual(stored);
  expect(here.batches).toHaveLength(1);
});

test("S16: a stale grant at the core steps down without refusing the edit", async () => {
  const here = openWorld({
    passes: usual,
    clients: { knows: async () => true, remember: async () => {} },
    openCore: async () => {
      const core = await newCore();

      return {
        ...core,
        step: (bytes) => {
          const input = decodeCoreInput(bytes);

          if (!input.ok || input.value.kind.case !== "decide") {
            return core.step(bytes);
          }

          const { value } = input.value.kind;
          const grants = value.access?.grants.map((grant) => ({ ...grant, passPosition: 0 }));

          if (!grants) {
            throw new Error("the signed group had no grants");
          }

          const stale = encodeCoreInput({
            kind: { case: "decide", value: { ...value, access: { grants } } },
          });

          if (!stale.ok) {
            throw new Error(stale.refusal.field);
          }

          return core.step(stale.bytes);
        },
      };
    },
  });

  expect((await removes(here)).tag).toBe("stored");
  const tab = await enters(here, { ...ben, position: 1 }, "B");
  tab.edit(edit("B1/x", "ben", [create("card")]));
  await becomes(tab.connection, "closed");
  expect(tab.reason()).toBe(ReconnectReason.steppedDown);
  expect(tab.heard.some((line) => line.includes("B1"))).toBe(false);
  expect(here.batches).toHaveLength(1);
});

test("S5: a newer floor retires the earlier unanswered edit before removal", async () => {
  const { here } = world();
  const tab = await enters(here, ben, "B");
  const reply = Promise.withResolvers<void>();
  here.answer(async (batch, really) => {
    const saved = await really(batch);
    await reply.promise;

    return saved;
  });
  tab.edit(edit("B1/x", "ben", [create("one")]));
  await becomes(() => here.batches.length, 1);
  tab.say({ case: "ping", value: {} }, 2);
  await hears(tab, "pong");
  const result = removes(here);
  reply.resolve();
  expect(await result).toEqual({ tag: "stored", history: "history", position: 2 });
  expect(tab.savedAt).toEqual([]);
  expect(tab.reason()).toBe(ReconnectReason.passNeeded);
});

test("S16: a fresh pass keeps messages sent during a retry of an earlier removal", async () => {
  const { here } = world();
  const saved = await removes(here);
  const benAgain = await enters(here, { ...ben, position: 1 }, "B");
  const release = Promise.withResolvers<void>();
  let waiting = false;
  here.finds(async (really) => {
    if (!waiting) {
      waiting = true;
      await release.promise;
    }

    return really();
  });
  const retry = removes(here);
  await becomes(() => waiting, true);
  benAgain.say({ case: "ping", value: {} });
  benAgain.edit(edit("B1/x", "ben", [create("new")]));
  await hears(benAgain, "pong");
  await hears(benAgain, "B1 saved");
  release.resolve();
  expect(await retry).toEqual(saved);
  expect(benAgain.connection()).toBe("open");
});
