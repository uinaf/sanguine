import { openOn } from "@sanguine.build/client/inside";
import {
  array,
  boolean,
  type InferOutput,
  null_,
  number,
  object,
  parse,
  parseJson,
  pipe,
  string,
  union,
} from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { ask as request, deadlineMs, freePort, sees } from "../../server/test/harness.ts";
import { marginMs, provenMs } from "../src/budget.ts";
import { Task, Weeks } from "../../server/test/planner.ts";
import { newTab } from "../../testing/src/tab.ts";
import { startCloudflare } from "./harness.ts";

const Disk = object({
  ...{ isBroken: boolean(), intents: number(), edits: number(), entries: number() },
  fence: number(),
});

const Reply = pipe(
  string(),
  parseJson(),
  union([null_(), boolean(), string(), array(union([string(), null_()])), Disk]),
);

type Reply = InferOutput<typeof Reply>;

type Named = Readonly<Record<string, string>>;

async function open() {
  const port = await freePort();
  const host = await startCloudflare(port, "intents-worker.ts");

  const call = async (path: string, asked: Named = {}): Promise<Reply> => {
    const values = Object.entries(asked).map(([name, value]) => [name, JSON.stringify(value)]);
    const { text } = await request({ port, path: `/test/${path}?${new URLSearchParams(values)}` });

    return parse(Reply, text);
  };

  const visit = async () => {
    const page = await openOn(Weeks, Weeks.name, {
      ...newTab(() => `http://localhost:${port}`, "weeks"),
      random: () => 0,
    });

    onTestFinished(() => page[Symbol.asyncDispose]());
    await page.loaded;

    return page;
  };

  return {
    call,
    visit,
    advance: (ms: number) => call("advance", { by: String(ms) }),
    disk: () => call("disk"),
    startPop: () => request({ port, path: "/test/start?agent=Pop" }),
    work: async (): Promise<string> => {
      const before = await call("work");

      await request({ port, path: "/test/start" });
      await expect.poll(() => call("work")).not.toBe(before);

      return String(await call("work"));
    },
    restart: async () => {
      await host.kill();
      await host.start();
    },
    loseAnswer: async (when: "entry fails" | "entry loses its answer", asked: Named) => {
      await call("break", { when });

      return call("add", asked).catch(() => "lost");
    },
  };
}

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof open>>["visit"]>>;

const refusal: unknown = expect.stringContaining("half of a surrogate pair");

const titles = (page: Page) =>
  page
    .list(Task)
    .map(({ title }) => title)
    .toSorted();

const first = (page: Page) => page.list(Task)[0] ?? expect.fail("no task");

test("a save whose answer was lost in a crash is found for its owner, whatever people did since", async () => {
  const { call, visit, work, disk, restart, loseAnswer } = await open();
  const generation = await work();
  const operation = { generation, operation: "one", payload: "feather" };

  const lost = loseAnswer("entry loses its answer", operation);
  await expect.poll(disk).toMatchObject({ isBroken: true, intents: 1, edits: 2 });
  expect(await call("ask", operation), "the journal has not answered the room").toBe("unknown");
  await restart();
  expect(await lost).toBe("lost");
  expect(await call("ask", operation), "nobody has claimed the canvas").toBe("unknown");

  const ann = await visit();

  expect(titles(ann)).toEqual(["feather"]);
  expect(await call("ask", operation)).toBe("saved");
  expect(await call("ask", { ...operation, payload: "wing" })).toBe("other_payload");
  expect(await call("ask", { ...operation, generation: "other" })).toBe("unknown");
  expect(await call("ask", { ...operation, person: "bob" })).toBe("unknown");
  expect(await call("ask", { ...operation, agent: "Pop" })).toBe("unknown");

  expect(await ann.edit(Task.update(first(ann), { title: "tail" }))).toMatchObject({
    status: "saved",
  });
  expect(await call("ask", operation)).toBe("saved");
  expect(await ann.edit(Task.remove(first(ann)))).toMatchObject({ status: "saved" });
  const before = await disk();
  expect(await call("ask", operation)).toBe("saved");
  expect(await disk(), "a question writes nothing").toEqual(before);
  expect(titles(await visit())).toEqual([]);

  await call("break", { when: "proof fails" });
  expect(await call("ask", operation), "an old instance cannot tell (O6)").toBe("unknown");
});

test("the intent is on disk before the save, and only a newer claim proves that nothing was saved", async () => {
  const { call, visit, work, disk, restart, loseAnswer } = await open();
  const operation = { generation: await work(), operation: "one", payload: "feather" };

  const lost = loseAnswer("entry fails", operation);
  await expect.poll(disk).toMatchObject({ isBroken: true, intents: 1, edits: 1 });
  expect(await call("ask", operation), "the room still tries").toBe("unknown");
  await restart();
  expect(await lost).toBe("lost");

  const ann = await visit();

  expect(await call("ask", operation)).toBe("not_saved");
  expect(titles(ann)).toEqual([]);

  for (const title of ["a", "b"]) {
    expect(await ann.edit(Task.create({ title, week: 1 }))).toMatchObject({ status: "saved" });
  }

  await call("cut");
  expect(await call("ask", operation), "it can be from before the start of the log").toBe(
    "unknown",
  );
  expect(await call("forget", operation), "so its intent is kept").toBe(false);
  expect(await disk()).toMatchObject({ intents: 1 });
  expect(titles(ann)).toEqual(["a", "b"]);
});

test("after a restart a run is kept until somebody could tell how its edit ended", async () => {
  const { call, visit, work, disk, restart, loseAnswer } = await open();
  const operation = { generation: await work(), operation: "one", payload: "feather" };
  const lost = loseAnswer("entry loses its answer", operation);

  await expect.poll(disk).toMatchObject({ isBroken: true, intents: 1, edits: 2 });
  await restart();
  expect(await lost).toBe("lost");
  expect(await call("ask", operation), "nobody has claimed the canvas").toBe("unknown");
  expect(await call("forget", operation)).toBe(false);
  expect(await disk()).toMatchObject({ intents: 1 });

  expect(titles(await visit())).toEqual(["feather"]);
  expect(await call("ask", operation)).toBe("saved");
  expect(await call("forget", operation)).toBe(true);
  expect(await disk()).toMatchObject({ intents: 0 });
});

test("one run sends an operation once, and the same name in the next run is another operation", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();
  const generation = await work();
  const operation = { operation: "one", payload: "feather" };

  expect(await call("add", { ...operation, twice: "yes" }), "both hear of the one edit").toEqual([
    ...["saved", "saved"],
    ...["saved", null],
  ]);
  await sees(() => titles(ann), ["feather"]);
  expect(await ann.edit(Task.remove(first(ann)))).toMatchObject({ status: "saved" });

  const before = await disk();

  expect(await call("add", operation)).toEqual(["saved", null]);
  expect(await call("add", { ...operation, payload: "wing" })).toEqual(["other_payload", null]);
  expect(await disk()).toEqual(before);

  await call("finish");
  await sees(() => ann.runs()[0]?.state.case, "ended");
  expect(await work()).not.toBe(generation);
  expect(await call("add", { ...operation, payload: "wing" })).toEqual(["saved", "saved"]);
  await sees(() => titles(ann), ["wing"]);
  expect(await call("ask", { ...operation, generation })).toBe("saved");
});

test("two operations at once keep their own edits, and a refused one stays not saved", async () => {
  const { call, visit, work, restart } = await open();
  const ann = await visit();

  expect(await ann.edit(Task.create({ title: "old", week: 1 }))).toMatchObject({ status: "saved" });

  const generation = await work();

  expect(await ann.edit(Task.remove(first(ann)))).toMatchObject({ status: "saved" });

  const refused = { operation: "remove", payload: "old" };

  const operations = ["a", "b"].map((name) => ({ operation: name, payload: name }));

  expect(
    await Promise.all([
      call("remove", refused),
      ...operations.map((operation) => call("add", operation)),
    ]),
  ).toEqual([
    ["not_saved", "refused"],
    ["saved", "saved"],
    ["saved", "saved"],
  ]);

  const askAll = () =>
    Promise.all([refused, ...operations].map((each) => call("ask", { ...each, generation })));

  expect(await askAll()).toEqual(["not_saved", "saved", "saved"]);
  expect(await call("remove", refused), "it is not sent again").toEqual(["not_saved", null]);
  await restart();
  expect(titles(await visit())).toEqual(["a", "b"]);
  expect(await askAll()).toEqual(["not_saved", "saved", "saved"]);
});

test("after a restore nobody promises anything about an older operation", async () => {
  const { call, visit, work, disk, restart } = await open();
  const operation = { generation: await work(), operation: "one", payload: "feather" };

  expect(await call("add", operation)).toEqual(["saved", "saved"]);
  expect(await call("ask", operation)).toBe("saved");
  await call("restore");
  expect(await call("ask", operation), "the claim is from before the restore").toBe("unknown");
  await restart();
  expect(titles(await visit())).toEqual(["feather"]);
  expect(await call("ask", operation)).toBe("unknown");
  expect(await call("forget", operation), "and its intent is kept").toBe(false);
  expect(await disk()).toMatchObject({ intents: 1 });
});

test("the limit of intents is a whole number from 1 on, and only the number type ends it", async () => {
  const { call } = await open();
  const wrong: unknown = expect.stringContaining('"mostIntents" must be a whole number');

  for (const most of ["NaN", "Infinity", "-1", "0", "1.5", "9007199254740992"]) {
    expect(await call("most", { most }), most).toEqual(wrong);
  }

  for (const most of ["1", "1000000", "9007199254740991"]) {
    expect(await call("most", { most }), most).toBeNull();
  }
});

test("without a place for its intent nothing is sent, until an ended run is forgotten", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();
  const generation = await work();
  const names = ["a", "b", "c"];

  for (const name of names) {
    expect(await call("add", { operation: name, payload: name })).toEqual(["saved", "saved"]);
  }

  const before = await disk();

  expect(await call("add", { operation: "d", payload: "d" })).toEqual(["full", null]);
  expect(await disk()).toEqual(before);
  expect(await call("add", { operation: "a", payload: "a" })).toEqual(["saved", null]);
  expect(await call("forget", { generation }), "the run still works").toBe(false);

  await call("finish");
  await sees(() => ann.runs()[0]?.state.case, "ended");
  expect(await call("add", { operation: "e", payload: "e" })).toEqual([
    "Error: this run of the agent is over",
    null,
  ]);
  expect(await call("forget", { generation, person: "bob" })).toBe(true);
  expect(await call("ask", { generation, operation: "a", payload: "a" })).toBe("saved");
  expect(await call("forget", { generation })).toBe(true);
  expect(await call("ask", { generation, operation: "a", payload: "a" })).toBe("unknown");

  await work();
  expect(await call("add", { operation: "d", payload: "d" })).toEqual(["saved", "saved"]);
  await sees(() => titles(ann), [...names, "d"]);
});

test("an edit that is refused before it has an intent was not sent, and its name stays free", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();
  const generation = await work();
  const operation = { operation: "one", payload: "feather" };
  const before = await disk();

  expect(await call("add", { ...operation, week: "99", twice: "yes" })).toEqual([
    ...["not_sent", "refused"],
    ...["not_sent", null],
  ]);
  expect(await call("ask", { ...operation, generation })).toBe("unknown");

  await call("break", { when: "intent fails" });
  expect(await call("add", operation), "the object cannot keep the intent").toEqual([
    ...["not_sent", "refused"],
  ]);
  expect(await call("ask", { ...operation, generation })).toBe("unknown");
  expect(await disk(), "nothing left the tab").toEqual(before);
  expect(titles(ann)).toEqual([]);

  await call("break");
  expect(await call("add", { ...operation, payload: "wing" })).toEqual(["saved", "saved"]);
  await sees(() => titles(ann), ["wing"]);
  expect(await call("ask", { ...operation, generation })).toBe("other_payload");
  expect(await call("ask", { ...operation, generation, payload: "wing" })).toBe("saved");
});

test("what the caller writes with the intent is kept exactly when the intent is", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();

  await work();

  const operation = { operation: "one", payload: "feather" };
  const before = await disk();

  expect(await call("add", { ...operation, issue: "refuse" })).toEqual(["not_sent", "refused"]);
  expect(await call("issued"), "the caller took it back").toEqual([]);
  await call("break", { when: "intent fails" });
  expect(await call("add", { ...operation, issue: "yes" })).toEqual(["not_sent", "refused"]);
  expect(await call("issued"), "there is no intent").toEqual([]);
  await call("break");
  expect(await disk()).toEqual(before);

  expect(await call("add", { ...operation, issue: "yes" })).toEqual(["saved", "saved"]);
  expect(await call("add", { ...operation, issue: "yes" })).toEqual(["saved", null]);
  expect(await call("issued"), "once, and not for a repeat").toEqual(["one"]);
  expect(await disk()).toMatchObject({ intents: 1 });
  await sees(() => titles(ann), ["feather"]);
});

test("an edit that is refused after it has an intent stays not saved", async () => {
  const { call, visit, work, disk, restart } = await open();
  const operation = { generation: await work(), operation: "one", payload: "feather" };

  await call("break", { when: "intent sync fails" });
  expect(await call("add", operation)).toEqual(["not_saved", "refused"]);
  await call("break");
  expect(await disk()).toMatchObject({ intents: 1 });
  expect(await call("ask", operation)).toBe("not_saved");
  expect(await call("add", operation), "it is not sent again").toEqual(["not_saved", null]);
  await restart();
  expect(titles(await visit())).toEqual([]);
  expect(await call("ask", operation)).toBe("not_saved");
});

test("a run is not forgotten while its edits are on their way, also under a new claim of the same object", async () => {
  const { advance, call, visit, work, disk } = await open();
  const ann = await visit();

  expect(await ann.edit(Task.create({ title: "old", week: 1 }))).toMatchObject({ status: "saved" });

  const generation = await work();
  const [one, two] = ["one", "two"].map((name) => ({ generation, operation: name, payload: name }));

  await call("break", { when: "intent sync waits" });

  const sent = [call("add", one), call("add", two)];

  void Promise.allSettled(sent);
  await expect
    .poll(disk, { message: "the second waits behind the first" })
    .toMatchObject({ intents: 1 });
  await call("finish");
  await expect
    .poll(() => call("add", { operation: "three", payload: "three" }))
    .toEqual(["Error: this run of the agent is over", null]);
  expect(await call("forget", { generation }), "the runtime still waits for both").toBe(false);

  await call("break", { when: "entry and proof fail" });
  await expect.poll(disk).toMatchObject({ isBroken: true, intents: 2 });

  const { fence } = parse(Disk, await disk());

  ann.hold([first(ann).id]);
  await advance(provenMs);
  await expect
    .poll(async () => parse(Disk, await disk()).fence, { timeout: deadlineMs })
    .toBeGreaterThan(fence);
  await call("break", { when: "entry fails" });
  expect(await call("ask", two), "the tab still has it, and sends it again (E6)").toBe("unknown");
  expect(await call("forget", { generation })).toBe(false);

  await call("break");
  await advance(provenMs + marginMs);
  expect(await Promise.all(sent)).toEqual([
    ["saved", "saved"],
    ["saved", "saved"],
  ]);
  expect(await call("ask", one)).toBe("saved");
  expect(await call("ask", two)).toBe("saved");
  await sees(() => titles(ann), ["old", "one", "two"]);
  expect(await call("forget", { generation }), "each has its answer").toBe(true);
  expect(await call("ask", two)).toBe("unknown");
  expect(await disk()).toMatchObject({ intents: 0 });
});

async function waitForHolds() {
  const room = await open();
  const { advance, call, visit, work, disk, startPop } = room;
  const ann = await visit();

  expect(await ann.edit(Task.create({ title: "old", week: 1 }))).toMatchObject({ status: "saved" });

  const operation = { generation: await work(), operation: "one", payload: "feather" };

  await startPop();
  await sees(
    () => ann.runs().map(({ agent, canStop }) => [agent, canStop]),
    [...[["Pop", true]], ...[["Pip", true]]],
  );

  const [pop, pip] = ann.runs().map(({ number: run }) => run);
  const { fence } = parse(Disk, await disk());

  await call("break", { when: "entry and proof fail" });

  const sent = call("add", operation);

  await expect.poll(disk).toMatchObject({ isBroken: true, intents: 1 });
  ann.hold([first(ann).id]);
  await advance(provenMs);
  await expect
    .poll(async () => parse(Disk, await disk()).fence, { timeout: deadlineMs })
    .toBeGreaterThan(fence);
  await call("clock", { at: "stand" });
  await call("break");

  return { ...room, ann, operation, sent, pop: pop ?? 0, pip: pip ?? 0 };
}

test("an edit whose tab closed while it waited is not saved once the end of its own run is", async () => {
  const { advance, call, work, disk, ann, operation, sent, pop, pip } = await waitForHolds();
  const { generation } = operation;

  expect(await ann.stop(pop)).toMatchObject({ status: "saved" });
  expect(await call("ask", operation), "another run has ended").toBe("unknown");
  expect(await ann.stop(pip)).toMatchObject({ status: "saved" });
  expect(await call("forget", { generation }), "the edit has no answer yet").toBe(false);
  expect(await sent, "the tab closed before the room decided").toEqual(["unknown", "undecided"]);

  const before = await disk();

  expect(await call("ask", operation)).toBe("not_saved");
  expect(await call("ask", { ...operation, payload: "wing" })).toBe("other_payload");
  expect(await call("ask", { ...operation, person: "bob" })).toBe("unknown");
  expect(await call("add", operation), "it is not sent again").toEqual(["not_saved", null]);
  expect(await disk()).toEqual(before);
  expect(await call("forget", { generation }), "it cannot land").toBe(true);
  expect(await call("ask", operation)).toBe("unknown");
  expect(await disk()).toMatchObject({ intents: 0 });

  await call("clock");
  await advance(provenMs + marginMs);
  await work();
  expect(await call("add", { operation: "one", payload: "wing" })).toEqual(["saved", "saved"]);
  await sees(() => titles(ann), ["old", "wing"]);
});

test.each([
  ["restore", "after a restore"],
  ["cut", "when the log starts after it"],
] as const)("%s: an edit without an answer stays unknown %s", async (event, _) => {
  const { call, ann, operation, sent, pip } = await waitForHolds();
  const { generation } = operation;

  expect(await ann.stop(pip)).toMatchObject({ status: "saved" });
  expect(await sent).toEqual(["unknown", "undecided"]);
  await call(event);
  expect(await call("ask", operation)).toBe("unknown");
  expect(await call("forget", { generation })).toBe(false);
  expect(await call("ask", operation), "and its intent is kept").toBe("unknown");
  expect(await call("disk")).toMatchObject({ intents: 1 });
  expect(titles(ann)).toEqual(["old"]);
});

test("the end of a run counts only when the journal has confirmed it, and only under a claim that holds", async () => {
  const { advance, call, disk, ann, operation, sent, pip } = await waitForHolds();
  const { edits } = parse(Disk, await disk());

  await call("break", { when: "entry loses its answer" });

  const stopped = ann.stop(pip);

  await expect.poll(disk).toMatchObject({ edits: edits + 1 });
  await advance(provenMs);
  expect(await call("ask", operation), "the journal has not answered the room").toBe("unknown");
  expect(await stopped).toMatchObject({ status: "saved" });
  expect(await sent).toEqual(["unknown", "undecided"]);
  expect(await call("ask", operation)).toBe("not_saved");
  await call("break", { when: "proof fails" });
  expect(await call("ask", operation), "an old instance cannot tell (O6)").toBe("unknown");
  expect(titles(ann)).toEqual(["old"]);
});

test("text that is not well formed is refused, and never counts as other text", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();
  const generation = await work();
  const replacement = { generation, operation: "\ufffd", payload: "\ufffd" };

  expect(await call("add", replacement)).toEqual(["saved", "saved"]);

  const before = await disk();

  for (const half of ["\ud800", "\udc00"]) {
    for (const name of ["operation", "payload"]) {
      const asked = { ...replacement, [name]: half };

      expect(await call("add", asked), name).toEqual([refusal, null]);
      expect(await call("add", { ...asked, operation: half }), name).toEqual([refusal, null]);
    }

    for (const name of ["operation", "payload", "canvas", "agent", "person", "generation"]) {
      expect(await call("ask", { ...replacement, [name]: half }), name).toEqual(refusal);
    }

    expect(await call("ask", { generation, operation: "new", payload: half })).toEqual(refusal);

    for (const name of ["canvas", "agent", "person", "generation"]) {
      expect(await call("forget", { generation: "other", [name]: half }), name).toEqual(refusal);
    }
  }

  expect(await disk()).toEqual(before);
  expect(await call("ask", replacement)).toBe("saved");
  expect(titles(ann)).toEqual(["\ufffd"]);
});

test("what the caller writes with the intent cannot wait, so a promise sends nothing", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();

  await work();

  const operation = { operation: "one", payload: "feather" };
  const before = await disk();

  expect(await call("add", { ...operation, issue: "later" })).toEqual(["not_sent", "refused"]);
  expect(await call("issued"), "what it wrote is taken back").toEqual([]);
  expect(await disk()).toEqual(before);
  expect(titles(ann)).toEqual([]);

  expect(await call("add", { ...operation, issue: "yes" })).toEqual(["saved", "saved"]);
  expect(await call("issued")).toEqual(["one"]);
  await sees(() => titles(ann), ["feather"]);
});

test("of two calls at once only the one that made the edit gets its answer", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();

  await work();

  const operation = { operation: "one", payload: "feather", twice: "yes", issue: "yes" };

  expect(await call("add", { ...operation, week: "99" }), "neither was sent").toEqual([
    ...["not_sent", "refused"],
    ...["not_sent", null],
  ]);
  expect(await call("issued")).toEqual([]);
  expect(await call("add", operation)).toEqual([...["saved", "saved"], ...["saved", null]]);
  expect(await call("issued"), "only the first call wrote something").toEqual(["one"]);
  expect(await disk()).toMatchObject({ intents: 1 });
  await sees(() => titles(ann), ["feather"]);
});

test("operations from before a restore keep their places, and a full object sends nothing", async () => {
  const { call, visit, work, disk, restart } = await open();
  const generation = await work();
  const names = ["a", "b", "c"];

  for (const name of names) {
    expect(await call("add", { operation: name, payload: name })).toEqual(["saved", "saved"]);
  }

  await call("finish");
  await expect
    .poll(() => call("add", { operation: "over", payload: "over" }))
    .toEqual(["Error: this run of the agent is over", null]);
  await call("restore");
  await restart();

  const ann = await visit();

  for (const name of names) {
    expect(await call("ask", { generation, operation: name, payload: name }), name).toBe("unknown");
  }

  expect(await call("forget", { generation }), "nobody can tell in this history").toBe(false);
  await work();

  const before = await disk();

  expect(before).toMatchObject({ intents: 3 });
  expect(await call("add", { operation: "d", payload: "d", issue: "yes" })).toEqual(["full", null]);
  expect(await call("issued"), "nothing was asked of the caller").toEqual([]);
  expect(await disk()).toEqual(before);
  expect(titles(ann)).toEqual(names);
});

test("a permission that ends while an intent waits stops what has not left, and a stop what has", async () => {
  const { call, visit, work, disk } = await open();
  const ann = await visit();
  const generation = await work();

  await sees(() => ann.runs()[0]?.canStop, true);

  const run = ann.runs()[0]?.number ?? expect.fail("no run");
  const one = { generation, operation: "one", payload: "one" };
  const two = { generation, operation: "two", payload: "two" };

  await call("break", { when: "intent sync waits" });

  const first = call("add", { ...one, issue: "checked" });

  await expect.poll(disk).toMatchObject({ intents: 1 });

  const second = call("add", { ...two, issue: "checked" });

  await expect.poll(() => call("asked"), { message: "the second waits too" }).toBe("2");
  await call("revoke");
  expect(await ann.stop(run)).toMatchObject({ status: "saved" });
  await call("break");

  expect(await Promise.all([first, second])).toEqual([
    ["not_saved", "refused"],
    ["not_sent", "refused"],
  ]);
  expect(await call("issued"), "the second had no permission any more").toEqual(["one"]);
  expect(await call("ask", one)).toBe("not_saved");
  expect(await call("ask", two)).toBe("unknown");
  expect(await disk()).toMatchObject({ intents: 1 });
  expect(titles(await visit())).toEqual([]);
});
