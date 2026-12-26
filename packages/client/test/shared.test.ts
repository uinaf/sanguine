import { setImmediate } from "node:timers/promises";
import { queryObjects } from "node:v8";

import { type Core, CoreTrapped } from "@sanguine.build/core";
import type { ServerMessageKind } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  bytesOf,
  create,
  created,
  deleted,
  entry,
  fieldSet,
  line,
  started,
  undone,
  newCore,
  object,
  plainFields,
  set,
  withEdit,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import { openClient } from "../src/client.ts";
import { openOn } from "../src/inside.ts";
import { openCopies } from "../src/shared.ts";
import {
  digestIn,
  entries,
  type Line,
  listOf,
  newDevice,
  newWires,
  refused,
  sees,
  taken,
  welcome,
  wordsOf,
  work,
} from "./harness.ts";
import { Plan, stored, Task, task } from "./plan.ts";

const card = bytesOf(entry("S1/s", "ann", [created("card", { x: 0 })]));

const moved = (number: number, x: number, before: number): Uint8Array =>
  bytesOf(entry(`S${number}/s`, "ann", [fieldSet("card", "x", x, before, "ann")]));

function newProcess() {
  const { seat } = openCopies(Plan);
  const process = { cores: 0, stops: false, isBroken: false, opens: Promise.resolve() };

  const openCore = async (): Promise<Core> => {
    if (process.isBroken) {
      throw new Error("no core");
    }

    await process.opens;

    const core = await newCore();

    process.cores += 1;

    return {
      ...core,
      step: (input) => {
        if (process.stops) {
          process.stops = false;

          return {
            ...core,
            step: () => {
              throw new CoreTrapped("planted");
            },
          }.step();
        }

        return core.step(input);
      },
    };
  };

  async function join(name: string, all: ReadonlyArray<Uint8Array> = [card], history = "history") {
    const { tab, ...wires } = newWires(newDevice(), openCore);
    const client = await openClient({ ...tab, joinCopy: seat().joinCopy }, () => {});

    onTestFinished(() => client.close());

    const shows = () => Object.fromEntries([...client.picture().objects.values()].map(plainFields));

    const greet = async (
      index: number,
      list: ReadonlyArray<Uint8Array> = all,
      history = "history",
    ): Promise<Line> => {
      const line = await wires.line(index);

      line.tell(welcome(list.length, name, history, name));

      if (list.length > 0) {
        line.tell(entries(0, ...list));
      }

      await sees(() => client.picture().connection, "live");

      return line;
    };

    const agent = { ...wires, wires, client, shows, greet };

    return { ...agent, server: await greet(0, all, history) };
  }

  return { process, join, seat, openCore };
}

type Agent = Awaited<ReturnType<ReturnType<typeof newProcess>["join"]>>;

const isLive = ({ client }: Agent): string => client.picture().connection;

async function passes(agent: Agent, ms: number): Promise<void> {
  await settle();
  agent.clock.pass(ms);
  await settle();
}

const madePin = (name: string, server: Line): Uint8Array =>
  bytesOf(
    withEdit(entry(`${name}1/x`, name, [created("pin", { x: 1 })]), { digest: digestIn(server) }),
  );

test("all agents of a process share one core, and it goes when the last one leaves", async () => {
  const { process, join } = newProcess();
  const [a, b] = [await join("A"), await join("B")];

  expect(process.cores).toBe(1);
  a.server.tell(entries(1, moved(2, 5, 0)));
  b.server.tell(entries(1, moved(2, 5, 0)));
  await sees(() => [a.shows(), b.shows()], [{ card: { x: 5 } }, { card: { x: 5 } }]);
  expect(a.client.picture().objects.get("card")).toBe(b.client.picture().objects.get("card"));
  await a.client.close();
  expect(a.shows(), "who has left has nothing any more").toEqual({});
  b.server.tell(entries(2, moved(3, 6, 5)));
  await sees(() => b.shows(), { card: { x: 6 } });
  await b.client.close();
  await join("C");
  expect(process.cores).toBe(2);
});

test("an agent hears only on its own connection that its edit is saved", async () => {
  const { join } = newProcess();
  const [a, b] = [await join("A"), await join("B")];

  await b.client.add(work([create("pin", { x: 1 })]));
  await sees(() => wordsOf(b.server), ["hello", "edit 1"]);

  const saved = madePin("B", b.server);

  a.server.tell(entries(1, saved));
  await sees(() => a.shows(), { card: { x: 0 }, pin: { x: 1 } });
  await b.client.add(work([set("pin", "x", 2)]));
  await b.client.add(work([set("card", "x", 3)]));
  expect(b.shows(), "each edit is there once").toEqual({ card: { x: 3 }, pin: { x: 2 } });
  expect(listOf(b)).toEqual(["B/1 waiting", "B/2 waiting", "B/3 waiting"]);
  expect(a.shows(), "nobody sees what is open").toEqual({ card: { x: 0 }, pin: { x: 1 } });
  b.server.tell(entries(1, saved));
  await sees(() => listOf(b), ["B/1 saved", "B/2 waiting", "B/3 waiting"]);
  expect(b.client.picture().list).toMatchObject([{ position: 2 }, {}, {}]);
  expect(b.shows()).toEqual({ card: { x: 3 }, pin: { x: 2 } });
  expect(b.problems).toEqual([]);
});

test("between two notices, an agent sees the same canvas, whatever the others bring", async () => {
  const { join } = newProcess();
  const [a, b] = [await join("A"), await join("B")];

  a.server.tell(entries(1, moved(2, 5, 0)));
  await sees(() => a.shows(), { card: { x: 5 } });
  expect([b.shows(), b.client.confirmed().position]).toEqual([{ card: { x: 0 } }, 1]);
  b.server.tell(entries(1, moved(2, 5, 0)));
  await sees(() => [b.shows(), b.client.confirmed().position], [{ card: { x: 5 } }, 2]);
});

test.for(["leaves", "hangs"] as const)(
  "an agent that %s in the middle of a large entry holds up nobody",
  async (how) => {
    const { process, join } = newProcess();
    const [a, b] = [await join("A"), await join("B")];
    const next = moved(2, 5, 0);

    const part = (from: number, to: number): ServerMessageKind => ({
      case: "part",
      value: { position: 2, offset: from, size: next.length, bytes: next.slice(from, to) },
    });

    a.server.tell(part(0, 10));
    await taken(a);

    if (how === "leaves") {
      await a.client.close();
    }

    b.server.tell(entries(1, next));
    b.server.tell(entries(2, moved(3, 6, 5)));
    await sees(() => b.shows(), { card: { x: 6 } });

    if (how === "hangs") {
      a.server.tell(part(10, next.length));
      a.server.tell(entries(2, moved(3, 6, 5)));
      await sees(() => [a.shows(), a.client.confirmed().position], [{ card: { x: 6 } }, 3]);
      expect(a.problems).toEqual([]);
    }

    expect(process.cores).toBe(1);
  },
);

test("an edit that stops the core is refused, and costs the others one new start", async () => {
  const { process, join } = newProcess();
  const [a, b, c] = [await join("A"), await join("B"), await join("C")];

  await b.client.add(work([set("card", "x", 7)]));
  process.stops = true;
  await expect(a.client.add(work([set("card", "x", 8)]))).rejects.toThrow("does not take the edit");
  expect(listOf(a)).toEqual(["new/1 refused"]);
  expect([isLive(b), isLive(c)], "the others work on").toEqual(["live", "live"]);
  expect(b.shows()).toEqual({ card: { x: 7 } });

  const next = moved(2, 5, 0);

  for (const other of [b, c]) {
    other.server.tell(entries(1, next));
    await sees(() => isLive(other), "offline");
    await passes(other, patience.longestPauseMs);
    await other.greet(1, [card, next]);
  }

  await passes(a, patience.longestPauseMs);
  await a.greet(1, [card, next]);
  expect([a, b, c].map((each) => each.shows()["card"])).toEqual([{ x: 5 }, { x: 7 }, { x: 5 }]);
  expect(listOf(b), "no edit is lost").toEqual(["B/1 waiting"]);
  expect(process.cores, "the first one, one for A alone, and one for all others").toBe(3);
  process.stops = true;
  await expect(a.client.add(work([set("card", "x", 8)]))).rejects.toThrow("does not take the edit");
  await b.client.add(work([set("card", "x", 9)]));
  expect(b.shows(), "A cannot stop the others again").toEqual({ card: { x: 9 } });
  expect([isLive(b), isLive(c)]).toEqual(["live", "live"]);
});

test("an edit that does not fit beside the open ones disturbs nobody", async () => {
  const { process, join } = newProcess();
  const [a, b] = [await join("A"), await join("B")];
  const large = work(Array.from({ length: 4000 }, (_, index) => set("card", "x", index)));

  for (let edit = 1; edit <= 24; edit += 1) {
    await a.client.add(large);
  }

  await expect(a.client.add(large)).rejects.toThrow("does not take the edit");
  await b.client.add(work([set("card", "x", 9)]));
  expect(b.shows()).toEqual({ card: { x: 9 } });
  expect([isLive(a), isLive(b), process.cores]).toEqual(["live", "live", 1]);
}, 30_000);

test("after a restore, each agent changes over when its own connection says so", async () => {
  const { process, join } = newProcess();
  const [a, b] = [await join("A"), await join("B")];
  const old = bytesOf(entry("S1/s", "ann", [created("card", { x: 40 })]));

  await b.client.add(work([set("card", "x", 7)]));
  a.server.cut();
  await passes(a, patience.longestPauseMs);
  await a.greet(1, [old], "restored");
  expect(a.shows()).toEqual({ card: { x: 40 } });
  expect(b.shows(), "nobody told B").toEqual({ card: { x: 7 } });
  expect(listOf(b)).toEqual(["B/1 waiting"]);
  b.server.cut();
  await passes(b, patience.longestPauseMs);
  await b.greet(1, [old], "restored");
  expect(b.shows()).toEqual({ card: { x: 40 } });
  expect(process.cores).toBe(2);
});

test("after a crash, nobody goes back behind what they have seen", async () => {
  const { process, join } = newProcess();
  const [b, a] = [await join("A"), await join("B")];
  const all = [card, moved(2, 5, 0), moved(3, 6, 5)];

  a.server.tell(entries(1, ...all.slice(1)));
  await sees(() => a.shows(), { card: { x: 6 } });
  await b.client.add(work([create("pin", { x: 1 })]));
  expect(b.shows(), "one sees what the other brought").toEqual({ card: { x: 6 }, pin: { x: 1 } });
  process.stops = true;
  await expect(a.client.add(work([set("card", "x", 8)]))).rejects.toThrow("does not take the edit");
  b.server.tell(entries(1, ...all.slice(1), moved(4, 7, 6)));
  await sees(() => isLive(b), "offline");
  await passes(b, patience.longestPauseMs);

  const again = await b.wires.line(1);

  again.tell(welcome(4, "A", "history", "A"));
  again.tell(entries(0, ...all.slice(0, 2)));
  again.tell(refused(1, "unavailable"));
  await sees(() => listOf(b), ["A/1 refused"]);
  expect(b.shows()["card"]).toEqual({ x: 6 });
  again.tell(entries(2, moved(3, 6, 5), moved(4, 7, 6)));
  await sees(() => b.shows(), { card: { x: 7 } });
});

test("an object that stays equal stays the same value, also when it is saved or loaded again", async () => {
  const { join } = newProcess();
  const a = await join("A");
  const cardOf = () => a.client.picture().objects.get("card");

  await a.client.add(work([set("card", "x", 7)]));
  await sees(() => wordsOf(a.server), ["hello", "edit 1"]);

  const open = cardOf();

  const saved = bytesOf(
    withEdit(entry("A1/x", "A", [fieldSet("card", "x", 7, 0, "ann")]), {
      digest: digestIn(a.server),
    }),
  );

  a.server.tell(entries(1, saved));
  await sees(() => listOf(a), ["A/1 saved"]);
  expect(cardOf()).toBe(open);
  a.server.cut();
  await passes(a, patience.longestPauseMs);
  await a.greet(1, [card, saved], "restored");
  expect(cardOf()).toBe(open);
});

test("a refused edit goes from the picture of its agent", async () => {
  const { join } = newProcess();
  const [a, b] = [await join("A"), await join("B")];

  await a.client.add(work([set("card", "x", 7)]));
  a.server.tell(refused(1, "unavailable"));
  await sees(() => listOf(a), ["A/1 refused"]);
  expect([a.shows(), b.shows()]).toEqual([{ card: { x: 0 } }, { card: { x: 0 } }]);
});

test("when no core opens, everybody tries again", async () => {
  const { process, join } = newProcess();
  const a = await join("A");

  process.stops = true;
  a.server.tell(entries(1, moved(2, 5, 0)));
  await sees(() => isLive(a), "offline");
  process.isBroken = true;
  await passes(a, patience.longestPauseMs);
  expect(isLive(a)).toBe("offline");
  process.isBroken = false;
  await passes(a, patience.longestPauseMs);
  await a.greet(1, [card, moved(2, 5, 0)]);
  expect(a.shows()).toEqual({ card: { x: 5 } });
});

test("an agent that leaves while its core still opens leaves no copy behind", async () => {
  const { process, join } = newProcess();
  const opens = Promise.withResolvers<void>();
  const a = await join("A");

  a.server.cut();
  await passes(a, patience.longestPauseMs);
  process.opens = opens.promise;
  (await a.wires.line(1)).tell(welcome(1, "A", "restored", "A"));
  await settle();

  const closed = a.client.close();

  await settle();
  opens.resolve();
  await closed;
  await join("B", [card], "restored");
  expect(process.cores, "nobody else has the second core of A").toBe(3);
});

test("a copy that is closed before its core is there takes none", async () => {
  const { process, join, seat, openCore } = newProcess();
  const copy = await seat().joinCopy({ openCore, historyId: "", failed: () => {} });
  const named = copy.name("history");

  copy.close();
  await named;
  await join("B");
  expect(process.cores, "nobody else has the core of the closed copy").toBe(2);
  copy.refresh();
  expect([...copy.objects.keys()]).toEqual([]);
});

test("agents that start together open one core, and it goes when none of them stays", async () => {
  const { process, join, seat, openCore } = newProcess();
  const options = { openCore, historyId: "", failed: () => {} };
  const copies = await Promise.all([seat().joinCopy(options), seat().joinCopy(options)]);

  expect(process.cores).toBe(1);
  copies.forEach((copy) => copy.close());
  await join("A");
  expect(process.cores).toBe(2);
});

const oldCore = async (): Promise<Core> => ({ ...(await newCore()), version: "0.0.1" });

test("an agent whose core does not open or has another version fails at once, and connects to nobody", async () => {
  const copies = openCopies(Plan);

  const open = async (openCore: () => Promise<Core>) => {
    const { tab, lines } = newWires(newDevice(), openCore);
    const opening = openOn(Plan, "plan-1", { ...tab, copies });

    opening.then(
      (canvas) => onTestFinished(() => canvas[Symbol.asyncDispose]()),
      () => {},
    );
    await expect(opening).rejects.toThrow();
    expect(lines).toEqual([]);

    return opening.catch(String);
  };

  expect(await open(oldCore)).toContain(
    "Install the same version of all @sanguine.build packages.",
  );
  expect(await open(() => Promise.reject(new Error("no core")))).toContain("no core");

  const { tab, line } = newWires(newDevice());
  const canvas = await openOn(Plan, "plan-1", { ...tab, copies });

  onTestFinished(() => canvas[Symbol.asyncDispose]());
  (await line(0)).tell(welcome(0, "A"));
  await canvas.loaded;
});

test("agents get the same nodes and lists, also after a restore, and none can write into them", async () => {
  const copies = openCopies(Plan);
  const all = [stored(task("one"), task("two"))];

  const open = async (name: string) => {
    const wires = newWires(newDevice());
    const canvas = await openOn(Plan, "plan-1", { ...wires.tab, copies });

    onTestFinished(() => canvas[Symbol.asyncDispose]());

    const greet = async (index: number, history: string) => {
      const server = await wires.line(index);

      server.tell(welcome(all.length, name, history, name));
      server.tell(entries(0, ...all));
      await sees(() => canvas.saveState().why, null);
    };

    await greet(0, "history");

    return { ...wires, canvas, greet };
  };

  const [one, two] = [await open("A"), await open("B")];
  const [a, b] = [one.canvas, two.canvas];
  const node = a.list(Task)[0] ?? expect.fail("there is no node");

  expect(a.list(Task)).toHaveLength(2);
  expect(a.list(Task)).toBe(b.list(Task));
  expect([node, a.list(Task)].map((each) => Object.isFrozen(each))).toEqual([true, true]);

  for (const { lines, clock, greet } of [one, two]) {
    lines[0]?.cut();
    await settle();
    clock.pass(patience.longestPauseMs);
    await greet(1, "restored");
  }

  expect(a.list(Task)).toBe(b.list(Task));
  expect(a.list(Task)[0]).toBe(node);
  void a.edit([Task.update(node, { week: 9 })]);
  await sees(() => a.get(Task, node.id)?.week, 9);
  expect(a.list(Task).map(({ week }) => week)).toEqual([9, 1]);
  expect(b.list(Task).map(({ week }) => week)).toEqual([1, 1]);
  await b[Symbol.asyncDispose]();
  expect([b.list(Task), b.get(Task, node.id), b.leftOut()], "after it was closed").toEqual([
    ...[[], undefined, 0],
  ]);
  expect(a.list(Task)).toHaveLength(2);
});

async function heldBytes(): Promise<number> {
  await setImmediate();
  queryObjects(Object, { format: "count" });
  await setImmediate();
  queryObjects(Object, { format: "count" });

  return process.memoryUsage().heapUsed;
}

const cards = Array.from({ length: 2000 }, (_, at) => `card-${at}`);
const robot = "robot 41/ann";

const written: ReadonlyArray<Uint8Array> = cards.map((id, at) =>
  bytesOf(entry(`R${at + 2}/r`, robot, [fieldSet(id, "x", at, 0, "ann")])),
);

const madeAll: ReadonlyArray<Uint8Array> = Array.from({ length: 40 }, (_, page) =>
  bytesOf(
    entry(
      `S${page + 1}/s`,
      "ann",
      cards.slice(page * 50, (page + 1) * 50).map((id) => created(id, { x: 0 })),
    ),
  ),
);

async function bytesFor(agents: number): Promise<number> {
  const { join } = newProcess();
  const all = [...madeAll, bytesOf(started("R1/r", robot))];
  const joined: Array<Agent> = [];

  for (let at = 0; at < agents; at += 1) {
    joined.push(await join(`A${at}`, all));
  }

  const before = await heldBytes();

  for (let from = 0; from < written.length; from += 100) {
    for (const { server } of joined) {
      server.tell(entries(all.length + from, ...written.slice(from, from + 100)));
    }

    await settle();
  }

  const runs = () => joined.map(({ client }) => client.picture().runs[0]?.changedObjects);

  await sees(
    runs,
    Array.from(joined, () => cards.length),
  );

  const after = await heldBytes();

  await Promise.all(joined.map(({ client }) => client.close()));

  return after - before;
}

test("20 agents keep what agents wrote once, and not 20 times", { timeout: 60_000 }, async () => {
  await bytesFor(1);

  const [one, twenty] = [await bytesFor(1), await bytesFor(20)];

  expect(one, "one agent keeps something").toBeGreaterThan(200_000);
  expect(twenty / one, `${twenty} bytes for 20 agents, ${one} for one`).toBeLessThan(2);
});

const planner = "planner 2/ann";
const runOf = ({ client }: Agent) => client.picture().runs[0];

test("an agent sees the undo of a run only on its own connection, and one that comes later sees all of it", async () => {
  const { join } = newProcess();

  const log = [
    card,
    bytesOf(started("R1/r", planner)),
    bytesOf(entry("R2/r", planner, [fieldSet("card", "x", 5, 0, "ann")])),
    bytesOf(entry("S2/s", "ann", [fieldSet("card", "x", 9, 5, planner)])),
  ];

  const last = bytesOf(undone("B1/b", "ben", 2, line("card", {}, { x: "ann" })));
  const [a, b] = [await join("A", log), await join("B", log)];
  const before = runOf(b);

  a.server.tell(entries(log.length, last));
  await sees(() => runOf(a)?.state.case, "undone");
  expect(before?.state).toEqual({ case: "open" });
  expect(runOf(b)).toBe(before);

  const c = await join("C", [...log, last]);

  b.server.tell(entries(log.length, last));
  await sees(() => runOf(b)?.state.case, "undone");
  expect(runOf(a)).toMatchObject({
    changedObjects: 1,
    state: { back: 0, kept: [{ object: "card", why: "changed", field: "x" }] },
  });
  expect([runOf(b), runOf(c)].map((run) => run === runOf(a))).toEqual([true, true]);
});

const undoneRun = [
  card,
  bytesOf(started("R1/r", planner)),
  bytesOf(entry("R2/r", planner, [fieldSet("card", "x", 5, 0, "ann")])),
  bytesOf(entry("S2/s", "ann", [fieldSet("card", "x", 9, 5, planner)])),
  bytesOf(undone("U1/u", "ben", 2, line("card", {}, { x: "ann" }))),
];

const deletion = bytesOf(entry("S3/s", "ann", [deleted(object("card", { x: [9, "ann"] }))]));

const goneIn = (agent: Agent): Array<string | undefined> => {
  const state = runOf(agent)?.state;

  return state?.case === "undone" ? state.kept.map(({ gone }) => gone?.id) : [];
};

test("a card that is deleted after an undo is in its list only for who has seen the deletion", async () => {
  const { join } = newProcess();
  const [a, b] = [await join("A", undoneRun), await join("B", undoneRun)];

  a.server.tell(entries(undoneRun.length, deletion));
  await sees(() => goneIn(a), ["card"]);
  expect(goneIn(b)).toEqual([undefined]);

  const c = await join("C", undoneRun);

  expect(goneIn(c), "one that comes later and is not as far").toEqual([undefined]);
  b.server.tell(entries(undoneRun.length, deletion));
  await sees(() => goneIn(b), ["card"]);
  expect(runOf(b)).toBe(runOf(a));

  const { state } = runOf(a) ?? expect.fail("there is no run");
  const kept = state.case === "undone" ? state.kept : [];

  expect([runOf(a), state, kept, kept[0]].map((each) => Object.isFrozen(each))).toEqual([
    ...[true, true, true, true],
  ]);
});

test("a restore begins with new runs, also while another agent still has the old ones", async () => {
  const { join } = newProcess();
  const [a, b] = [await join("A", undoneRun), await join("B", undoneRun)];
  const restored = undoneRun.slice(0, 3);

  for (const agent of [a, b]) {
    agent.server.cut();
    await passes(agent, patience.longestPauseMs);
    await agent.greet(1, restored, "restored");
    expect(runOf(agent)).toMatchObject({ changedObjects: 1, state: { case: "open" } });
    expect(runOf(b)?.state.case, "B").toBe(agent === a ? "undone" : "open");
  }

  expect(runOf(a)).toBe(runOf(b));
});

test("an agent that joins after all others have left has every run", async () => {
  const { join } = newProcess();
  const [a, b] = [await join("A", undoneRun), await join("B", undoneRun)];
  const before = runOf(a);

  await a.client.close();
  await b.client.close();

  const c = await join("C", [...undoneRun, deletion]);

  expect(goneIn(c)).toEqual(["card"]);
  expect(before).toMatchObject({ number: 2, changedObjects: 1, state: { case: "undone" } });
  expect(runOf(c)).toMatchObject({ number: 2, changedObjects: 1, state: { back: 0 } });
});
