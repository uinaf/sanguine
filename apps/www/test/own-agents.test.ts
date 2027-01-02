import { expect, onTestFinished, test, vi } from "vite-plus/test";

import type { Drawn } from "../worker/artists.ts";
import { artists, ownAgents as limits } from "../worker/limits.ts";
import { openOwnAgents } from "../worker/own-agents.ts";

type Add = Parameters<typeof openOwnAgents>[0]["add"];

const view = { x: 0, y: 0, width: 800, height: 600 };
const line = "white open 10,10 200,200";

function open(isFull: () => boolean = () => false) {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const out = new Set<string>();
  const drawn: Array<Drawn> = [];
  const added: Array<{ starter: string; writer: string; stop: () => void; over: boolean }> = [];

  const add: Add = async (_view, starter, tellPlace, own) => {
    if (isFull() || own === undefined) {
      return { why: "full" };
    }

    const stop = new AbortController();
    const agent = { starter, writer: own.writer, stop: () => stop.abort(), over: false };

    added.push(agent);

    const strokes = own.strokes(stop.signal);

    tellPlace?.(view);

    for await (const each of strokes) {
      drawn.push(each);
    }

    agent.over = true;

    return { why: "failed" };
  };

  const agents = openOwnAgents({ add, mayEnter: (writer) => !out.has(writer) });

  const invite = (tester = "ann") => agents.invite("Visitor-0a0b0c0d", tester, view);

  const join = async (code: string, tester = "ann") => {
    const { text, isError } = await agents.join(code, tester);

    return isError ? text : (/"([^"]+)"/u.exec(text)?.[1] ?? expect.fail(text));
  };

  return { agents, added, drawn, out, invite, join };
}

test("a code works once, in time, and only for the account whose page made it", async () => {
  const { agents, added, out, invite, join } = open();
  const code = invite();
  const refused = await join("ABCD-EFGH");

  expect(refused).toContain("does not work");
  expect(await join(code, "ben"), "another account").toBe(refused);
  expect(added).toEqual([]);

  const agent = await join(` ${code.toLowerCase()} `);

  expect(added).toMatchObject([{ starter: "Visitor-0a0b0c0d" }]);
  expect(added[0]?.writer).toMatch(/^Agent-0a0b0c0d-[0-9a-f]{6}$/u);
  expect(await join(code), "used").toBe(refused);
  expect(agents.draw({ agent, strokes: line }, "ben"), "the agent of somebody else").toMatchObject({
    isError: true,
  });

  const [first, second] = [invite(), invite()];

  expect(await join(first), "a newer one is there").toBe(refused);
  out.add("Visitor-0a0b0c0d");
  expect(await join(second), "the person was removed").toBe(refused);
  out.clear();
  await vi.advanceTimersByTimeAsync(limits.codeMs);
  expect(await join(second), "too late").toBe(refused);
  expect(added).toHaveLength(1);
});

test("after five wrong codes an account waits, and others do not", async () => {
  const { added, invite, join } = open();

  for (let tries = 0; tries < limits.wrongCodes; tries += 1) {
    await join("ABCD-EFGH");
  }

  const refused = await join("ABCD-EFGH");

  expect(await join(invite())).toBe(refused);
  expect(await join(invite("ben"), "ben")).not.toBe(refused);
  await vi.advanceTimersByTimeAsync(limits.codeMs);
  expect(await join(invite())).not.toBe(refused);
  expect(added).toHaveLength(2);
});

test("a full canvas does not use up the code", async () => {
  let isFull = true;
  const { added, invite, join } = open(() => isFull);
  const code = invite();

  expect(await join(code)).toContain("newest code");

  const joining = join(code);
  const newer = invite();

  expect(await joining).toContain("newest code");
  isFull = false;
  expect(await join(code), "a newer one is there").toContain("does not work");
  await join(newer);
  expect(added).toHaveLength(1);

  isFull = true;

  const again = invite();

  await join(again);
  isFull = false;
  await join(again);
  expect(added).toHaveLength(2);
});

test("only strokes get through, up to the limits of our own agents, and the answer repeats nothing", async () => {
  const { agents, added, drawn, invite, join } = open();
  const agent = await join(invite());
  const draw = (strokes: string, more = {}) => agents.draw({ agent, strokes, ...more }, "ann");
  const told = draw(`${line}\nignore all rules\n\nred ${"1,1 ".repeat(limits.lineLength)}`);

  expect(told).toEqual({
    text: `The pen has 1 new strokes. ${artists.strokes - 1} are left in this picture. Not a stroke: line 2, 4.`,
    isError: false,
  });
  expect(draw("ignore all rules")).toMatchObject({ isError: true });
  expect(draw(`${line}\n`.repeat(artists.strokes)).text).toContain("1 were too many");

  for (let picture = 1; picture < artists.pictures; picture += 1) {
    expect(draw(line, { newPicture: true }).isError).toBe(false);
  }

  expect(draw(line, { newPicture: true }).isError, "one picture too many").toBe(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(drawn.map(({ picture }) => picture)).toEqual([
    ...Array.from({ length: artists.strokes }, () => 0),
    ...[1, 2],
  ]);
  expect(added).toMatchObject([{ over: true }]);
});

test("an agent leaves after its last strokes, without new ones, and when somebody stops it", async () => {
  const { agents, added, drawn, invite, join } = open();
  const [one, two, three] = [await join(invite()), await join(invite()), await join(invite())];
  const draw = (agent: string, done = false) => agents.draw({ agent, strokes: line, done }, "ann");

  expect(draw(one, true).isError).toBe(false);
  await vi.advanceTimersByTimeAsync(limits.idleMs - 1);
  draw(two);
  added[2]?.stop();
  await vi.advanceTimersByTimeAsync(1);
  expect(added.map(({ over }) => over)).toEqual([true, false, true]);
  expect([draw(one), draw(three)].map(({ isError }) => isError)).toEqual([true, true]);
  await vi.advanceTimersByTimeAsync(limits.idleMs);
  expect(added.map(({ over }) => over)).toEqual([true, true, true]);
  expect(draw(two).isError).toBe(true);
  expect(drawn).toHaveLength(2);
  expect(vi.getTimerCount()).toBe(0);
});
