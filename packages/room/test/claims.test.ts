import { setImmediate } from "node:timers/promises";

import type { Claim, Extension, Held, Owner, Why } from "@sanguine.build/journal";
import { expect, test } from "vite-plus/test";

import { keepWithTimer } from "../src/claims.ts";
import { newClock } from "./harness.ts";

type Question = { attempt: string; why: Why | undefined };

type Asked = ({ tag: "claimed" } & Claim) | Held;

const claimed: Asked = {
  tag: "claimed",
  history: "history",
  fence: 7,
  head: 0,
  earlier: [],
  wasFree: true,
};

const held = async (): Promise<Extension> => "held";
const never = () => new Promise<never>(() => {});

const heldBy = (attempt: string, address = "there", leftMs = 4000): Asked => ({
  ...{ tag: "held", address, attempt, leftMs },
});

function newServer(claim: (question: Question, count: number) => Promise<Asked>) {
  const clock = newClock();
  const questions: Array<Question> = [];
  const givenBack: Array<Owner & { isFree: boolean }> = [];
  const steady = { ms: 0 };
  let extend = held;
  let extensions = 0;
  let ids = 0;

  const pass = async (ms: number): Promise<void> => {
    steady.ms += ms;
    clock.pass(ms);
    await setImmediate();
  };

  const kept = keepWithTimer({
    ...{ clock, steady: () => steady.ms, address: "here" },
    mayLiveAt: (address) => address !== "nobody there",
    newId: () => `${(ids += 1)}`,
    journal: {
      claim: async (_canvas, _address, attempt, why) => {
        questions.push({ attempt, why });

        return claim({ attempt, why }, questions.length);
      },
      extend: async (owners) => {
        extensions += 1;

        const answer = await extend();

        return owners.map(() => answer);
      },
      giveBack: async (owner, isFree) => {
        givenBack.push({ ...owner, isFree });
      },
    },
  });

  const stopped = new AbortController();
  const claims = { ...kept, open: (canvas: string) => kept.open(canvas, stopped.signal) };

  return {
    ...{ claims, stopped, clock, questions, givenBack, steady, pass },
    extensions: () => extensions,
    extends: (next: () => Promise<Extension>) => {
      extend = next;
    },
  };
}

const passes = async (server: ReturnType<typeof newServer>, ms: number): Promise<void> => {
  await setImmediate();

  for (let passed = 0; passed < ms; passed += 100) {
    await server.pass(100);
  }
};

test("one timer extends the claims of all canvases, and the room may always send", async () => {
  const server = newServer(async () => claimed);
  const one = await server.claims.open("one");
  const two = await server.claims.open("two");

  await passes(server, 20_000);
  expect([one.kept.mayShow(), two.kept.mayShow()]).toEqual([true, true]);
  expect(server.extensions(), "one question each second for both").toBe(20);
});

test("a server that stood still is quiet before its first late timer runs", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");

  await passes(server, 1000);
  server.steady.ms += 10_000;
  server.clock.pass(10_000);

  const mayShow = kept.mayShow();

  expect(mayShow, "in the same moment").not.toBe(true);
  expect(await mayShow, "nobody took the canvas, so the room goes on").toBe(true);
  expect(kept.mayShow()).toBe(true);
  expect(kept.lost.aborted).toBe(false);
});

test("a server that stood still while another one claimed has lost its canvas", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");

  server.extends(async () => "lost");
  server.steady.ms += 10_000;
  server.clock.pass(10_000);

  const mayShow = kept.mayShow();

  expect(mayShow).not.toBe(true);
  expect(await mayShow).toBe(false);
  expect(kept.lost.aborted).toBe(true);
  expect(await kept.mayShow()).toBe(false);
});

test("a claim ends 5 seconds after the question, however late the answer comes", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");
  const late = Promise.withResolvers<Extension>();

  server.extends(() => (server.extensions() <= 3 ? late.promise : never()));
  await passes(server, 4900);
  expect(kept.mayShow()).toBe(true);
  await server.pass(100);

  const mayShow = kept.mayShow();

  expect(mayShow).not.toBe(true);
  await passes(server, 3000);
  late.resolve("held");
  expect(await Promise.race([mayShow, setImmediate("quiet")]), "asked 5 s ago or more").toBe(
    "quiet",
  );

  server.extends(never);

  const stored = kept.extending();

  await passes(server, 1000);
  stored();
  expect(await mayShow, "a commit extends it too").toBe(true);
  await passes(server, 3900);
  expect(kept.mayShow()).toBe(true);
  await server.pass(100);
  expect(kept.mayShow(), "5 seconds after the commit was sent").not.toBe(true);
});

test("a wall clock that goes back, or a steady one that stops, makes no claim longer", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");

  server.extends(never);
  server.clock.jump(-60_000);
  server.steady.ms += 5000;
  expect(kept.mayShow(), "the wall clock went back").not.toBe(true);
  kept.extending()();
  expect(kept.mayShow()).toBe(true);
  server.clock.pass(5000);
  expect(kept.mayShow(), "the computer was asleep").not.toBe(true);
});

test("a canvas that is busy is neither extended nor lost", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");

  server.extends(async () => "busy");
  await passes(server, 5000);
  expect(kept.mayShow()).not.toBe(true);
  expect(kept.lost.aborted).toBe(false);
});

test("a room waits for the claim of another server, and asks with a new id each time", async () => {
  const server = newServer(async (_, count) => (count < 4 ? heldBy("other") : claimed));
  const opening = server.claims.open("canvas");

  await passes(server, 600);
  expect((await opening).claim).toEqual({
    history: "history",
    fence: 7,
    head: 0,
    earlier: [],
    wasFree: true,
  });
  expect(server.questions.map(({ attempt }) => attempt)).toEqual(["1", "2", "3", "4"]);
});

test("a room gives up when the other server lives, and says where it is", async () => {
  const server = newServer(async () => heldBy("other"));
  const opening = server.claims.open("canvas").catch(String);

  await passes(server, 6200);
  expect(await opening).toBe('Error: another server has the canvas "canvas": there');
});

test("the journal hears that nobody lives at the address of the owner", async () => {
  const server = newServer(async ({ why }) =>
    why === undefined ? heldBy("other", "nobody there", 2900) : claimed,
  );

  const opening = server.claims.open("canvas");

  await passes(server, 200);
  await opening;
  expect(server.questions.map(({ why }) => why)).toEqual([undefined, { tag: "no_owner_there" }]);
});

test("a question without an answer is asked again with the same id", async () => {
  const server = newServer(async (_, count) => {
    if (count === 1) {
      throw new Error("no connection");
    }

    return count === 2 ? never() : claimed;
  });

  const opening = server.claims.open("canvas");

  await passes(server, 5400);
  await opening;
  expect(server.questions.map(({ attempt }) => attempt)).toEqual(["1", "1", "1"]);
});

test("a room asks again with its own older id when the journal names it", async () => {
  const server = newServer(async ({ attempt }, count) =>
    count === 1 ? heldBy("other") : attempt === "1" ? claimed : heldBy("1", "here"),
  );

  const opening = server.claims.open("canvas");

  await passes(server, 200);
  await opening;
  expect(server.questions.map(({ attempt }) => attempt)).toEqual(["1", "2", "1"]);
});

test("a late answer counts, and a second one gives nothing back", async () => {
  const late = Promise.withResolvers<Asked>();
  const server = newServer(async (_, count) => (count === 1 ? late.promise : never()));
  const opening = server.claims.open("canvas");

  await passes(server, 5400);
  expect(server.questions).toHaveLength(2);
  late.resolve(claimed);
  expect((await opening).claim.fence).toBe(7);
  await passes(server, 1000);
  expect(server.givenBack).toEqual([]);
});

test("a late answer that the canvas is held counts, also while the next question has none", async () => {
  const late = Promise.withResolvers<Asked>();

  const server = newServer(async ({ attempt }, count) =>
    attempt === "1" ? (count === 1 ? late.promise : never()) : claimed,
  );

  const opening = server.claims.open("canvas");

  await passes(server, 5400);
  late.resolve(heldBy("other"));
  await passes(server, 200);
  await opening;
  expect(server.questions.map(({ attempt }) => attempt)).toEqual(["1", "1", "2"]);
});

test("a database that answered no extension for a while still extends the claims after it", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");

  server.extends(never);
  await passes(server, 6000);
  expect(kept.mayShow()).not.toBe(true);
  server.extends(held);
  await passes(server, 6000);
  expect(kept.mayShow()).toBe(true);
});

test("the end of a planned stop gives back what no room gave back", async () => {
  const server = newServer(async (_, count) => (count < 4 ? claimed : never()));
  const one = await server.claims.open("one");
  const two = await server.claims.open("two");

  await server.claims.open("still opening");
  await one.kept.end("reopen");
  await two.kept.end("leave");

  const again = server.claims.open("one").catch(String);

  await setImmediate();
  server.stopped.abort();
  await again;
  await server.claims.stop();
  expect(server.givenBack.map(({ canvas }) => canvas)).toEqual(["one", "still opening"]);
  expect(
    server.givenBack.some(({ isFree }) => isFree),
    "a hold can be left",
  ).toBe(false);

  const before = server.extensions();

  await passes(server, 3000);
  expect(server.extensions()).toBe(before);
});

test.each([true, false])(
  "a claim that comes too late is given back as it was: %s",
  async (wasFree) => {
    const late = Promise.withResolvers<Asked>();
    const server = newServer(() => late.promise);
    const opening = server.claims.open("canvas").catch(String);

    await passes(server, 10_400);
    expect(await opening).toBe('Error: nobody answers who has the canvas "canvas"');
    late.resolve({ ...claimed, wasFree });
    await setImmediate();
    expect(server.givenBack[0]).toEqual({
      ...{ canvas: "canvas", history: "history", fence: 7 },
      isFree: wasFree,
    });
  },
);

test("a room that ends gives the canvas back only when it says so", async () => {
  const server = newServer(async () => claimed);
  const one = await server.claims.open("one");
  const two = await server.claims.open("two");

  await one.kept.end("leave");
  await two.kept.end("give back");
  expect(server.givenBack.map(({ canvas }) => canvas)).toEqual(["two"]);

  const before = server.extensions();

  await passes(server, 3000);
  expect(server.extensions(), "nothing is left to extend").toBe(before);
});

test("a server without an address does not start", () => {
  expect(() =>
    keepWithTimer({
      ...{
        clock: newClock(),
        steady: () => 0,
        address: "",
        mayLiveAt: () => true,
        newId: () => "1",
      },
      journal: {
        claim: async () => claimed,
        extend: async () => [],
        giveBack: async () => {},
      },
    }),
  ).toThrow("a server needs an address");
});

test("a canvas is free only without holds, and after its own owner has waited", async () => {
  const wasFree = [true, true, false, false];

  const server = newServer(async (_, count) => ({
    ...claimed,
    wasFree: wasFree[count - 1] ?? true,
  }));

  const quiet = await server.claims.open("quiet");
  const dragging = await server.claims.open("dragging");
  const early = await server.claims.open("early");
  const late = await server.claims.open("late");

  await quiet.kept.end("give back");
  await dragging.kept.end("give back with holds");
  await passes(server, 5200);
  await early.kept.end("give back");
  await passes(server, 100);
  await late.kept.end("give back");
  expect(server.givenBack.map(({ canvas, isFree }) => [canvas, isFree])).toEqual([
    ["quiet", true],
    ["dragging", false],
    ["early", false],
    ["late", true],
  ]);
});

test("a room of the same server need not wait for the claim of the one before", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");

  await kept.end("reopen");
  await server.claims.open("canvas");
  expect(server.questions.map(({ why }) => why)).toEqual([
    undefined,
    { tag: "again", owner: { canvas: "canvas", history: "history", fence: 7 } },
  ]);
});

test("a server that stops asks for no canvas any more", async () => {
  const server = newServer(async () => heldBy("other"));
  const opening = server.claims.open("canvas").catch(String);

  await passes(server, 300);
  server.stopped.abort();
  expect(await opening).toBe("Error: the server is closed");

  const { length } = server.questions;

  await passes(server, 1000);
  expect(server.questions).toHaveLength(length);
});

test("agents wait after a claim, but not when the canvas was free", async () => {
  const free = await newServer(async () => claimed).claims.open("canvas");
  const server = newServer(async () => ({ ...claimed, wasFree: false }));
  const { kept } = await server.claims.open("canvas");

  expect(free.kept.agentsWaitMs()).toBe(0);
  expect(kept.agentsWaitMs(), "one claim and the clock margin").toBe(5250);
  server.clock.pass(60_000);
  expect(kept.agentsWaitMs(), "somebody set the time of day").toBe(5250);
  server.steady.ms += 5000;
  expect(kept.agentsWaitMs()).toBe(250);
  server.steady.ms += 300;
  expect(kept.agentsWaitMs()).toBe(0);
});

test("a claim says how long it is still sure, from the question on", async () => {
  const server = newServer(async () => claimed);
  const { kept } = await server.claims.open("canvas");

  expect(kept.leftMs()).toBe(5000);
  server.extends(never);
  server.steady.ms += 1200;
  expect(kept.leftMs()).toBe(3800);
  server.steady.ms += 4000;
  expect(kept.leftMs()).toBeLessThanOrEqual(0);
});

test("the wait of the agents counts from the answer, because the last owner went on until then", async () => {
  const answer = Promise.withResolvers<Asked>();
  const server = newServer(async () => answer.promise);
  const opening = server.claims.open("canvas");

  await passes(server, 1000);
  answer.resolve({ ...claimed, wasFree: false });

  const { kept } = await opening;

  expect(kept.agentsWaitMs()).toBe(5250);
  expect(kept.leftMs(), "the claim counts from the question").toBe(4000);
});
