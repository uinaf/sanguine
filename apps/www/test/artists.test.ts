import { array, nullable, number, object, parse, safeParse, string, tuple, unknown } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { pausedMs } from "../src/drawing/limits.ts";
import { openArtists } from "../worker/artists.ts";
import { artists as limits, presence as roomLimits } from "../worker/limits.ts";
import { type Box, readStroke } from "../worker/sketch.ts";
import { openPresence } from "../worker/presence.ts";

type Options = Parameters<typeof openArtists>[0];

const view = { x: 0, y: 0, width: 800, height: 600 };
const gone = expect.stringContaining('"sample":null');

const Cursor = object({
  writer: string(),
  sample: nullable(
    object({
      at: tuple([number(), number()]),
      trail: array(unknown()),
    }),
  ),
});

const lastCursor = (seen: Array<string>, writer: string) =>
  seen
    .flatMap((text) => {
      const read = safeParse(Cursor, JSON.parse(text));

      return read.success && read.output.writer === writer ? [read.output.sample] : [];
    })
    .at(-1);

function open(openDrawing: Options["openDrawing"], ask?: Options["ask"]) {
  const join = openPresence();
  const seen: Array<string> = [];
  const asked: Array<AbortSignal> = [];

  join("Visitor-1", (text) => {
    seen.push(text);

    return true;
  });

  const artists = openArtists({
    ...{ join, openDrawing, hasPeople: () => true, report: () => {} },
    async *ask(_letter, stopped) {
      asked.push(stopped);
      yield* [];
      await new Promise((resolve) => {
        stopped.addEventListener("abort", resolve);
      });
    },
    ...(ask && { ask }),
  });

  return { artists, seen, asked };
}

test("Stop ends the question to the model at once, also while the room does not answer", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const writers: Array<string> = [];

  const { artists, seen, asked } = open((writer) => {
    writers.push(writer);

    return new Promise(() => {});
  });

  const added = artists.add(view, "Visitor-1");

  expect(asked.map(({ aborted }) => aborted)).toEqual([false]);
  const writer = writers[0] ?? expect.fail("no agent");
  await artists.stop(writer);
  expect(asked.map(({ aborted }) => aborted)).toEqual([true]);
  expect(await added).toEqual({ why: "failed" });
  await vi.advanceTimersByTimeAsync(roomLimits.everyMs);
  expect(lastCursor(seen, writer), "the stopped agent's cursor is cleared on time").toBeNull();
  await vi.advanceTimersByTimeAsync(roomLimits.goneMs);
  expect(lastCursor(seen, writer), "a later roster packet does not hide the clear").toBeNull();
});

test("an agent that cannot open the drawing leaves, and its cursor goes", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const writers: Array<string> = [];

  const { artists, seen, asked } = open((writer) => {
    writers.push(writer);

    return Promise.reject(new Error("the room is down"));
  });

  expect(await artists.add(view, "Visitor-1")).toEqual({ why: "failed" });
  expect(asked.map(({ aborted }) => aborted)).toEqual([true]);
  const writer = writers[0] ?? expect.fail("no agent");
  await vi.advanceTimersByTimeAsync(roomLimits.everyMs);
  expect(lastCursor(seen, writer), "the failed agent's cursor is cleared on time").toBeNull();
  await vi.advanceTimersByTimeAsync(roomLimits.goneMs);
  expect(lastCursor(seen, writer), "a later roster packet does not hide the clear").toBeNull();
});

test("an agent gives its place back when the room never answers", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const { artists, asked } = open(() => new Promise(() => {}));
  const added = Array.from({ length: limits.most }, () => artists.add(view, "Visitor-1"));

  expect(await artists.add(view, "Visitor-1")).toEqual({ why: "full" });
  await vi.advanceTimersByTimeAsync(limits.startMs + limits.lastSaveMs);
  expect(await Promise.all(added)).toEqual(added.map(() => ({ why: "failed" })));
  expect(asked.every(({ aborted }) => aborted)).toBe(true);

  void artists.add(view, "Visitor-1");
  expect(asked).toHaveLength(limits.most + 1);
});

test("whoever asks too often, the next person can add an agent soon", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const { artists } = open(() => Promise.reject(new Error("the room is down")));

  const add = async (starter: string) => {
    const agent = await artists.add(view, starter);

    return "why" in agent && agent.why;
  };

  for (let each = 0; each < limits.atOnce; each += 1) {
    expect(await add("Visitor-1")).toBe("failed");
  }

  for (let each = 0; each < 100; each += 1) {
    expect(await add("Visitor-1")).toBe("tooMany");
  }

  await vi.advanceTimersByTimeAsync(limits.nextMs);
  expect(await add("Visitor-2")).toBe("failed");
  expect(await add("Visitor-2")).toBe("tooMany");
});

test("the agents of somebody who is removed stop, and those of others go on", () => {
  const { artists, asked } = open(() => new Promise(() => {}));

  void artists.add(view, "Visitor-1");
  void artists.add(view, "Visitor-2");
  artists.stopAllOf("Visitor-1");

  expect(asked.map(({ aborted }) => aborted)).toEqual([true, false]);
});

const line = async function* ask() {
  yield readStroke("white open 0,0 400,400") ?? expect.fail("no stroke");
};

const roomThat =
  (edit: () => Promise<never>): Options["openDrawing"] =>
  async () => ({
    ...{ loaded: Promise.resolve(), list: () => [], edit },
    [Symbol.asyncDispose]: async () => {},
  });

test.each([
  ["refused", () => Promise.reject(new Error("no room for it"))],
  ["never answered", () => new Promise<never>(() => {})],
])("a last stroke that is %s is not called done", async (_, edit) => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const { artists } = open(roomThat(edit), line);
  const added = artists.add(view, "Visitor-1");

  await vi.advanceTimersByTimeAsync(60_000);

  const agent = await added;

  expect("over" in agent && (await agent.over)).toBe("unsaved");
});

test("Stop takes the cursor away at once while the last stroke is not answered", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  let isSaving = false;

  const { artists, seen } = open(
    roomThat(() => {
      isSaving = true;

      return new Promise(() => {});
    }),
    line,
  );

  const added = artists.add(view, "Visitor-1");

  while (!isSaving) {
    await vi.advanceTimersByTimeAsync(50);
  }

  await vi.advanceTimersByTimeAsync(200);
  expect(seen.at(-1)).not.toEqual(gone);

  const agent = await added;

  void artists.stop("writer" in agent ? agent.writer : "");
  await vi.advanceTimersByTimeAsync(100);
  expect(seen.at(-1)).toEqual(gone);
});

test("a prepared picture is the next agent's first one, its pen glides, and Stop ends its question", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const questions: Array<AbortSignal> = [];

  const { artists, seen } = open(
    roomThat(() => new Promise(() => {})),
    async function* ask(_letter, stopped) {
      questions.push(stopped);
      yield readStroke("white open 0,0 400,0") ?? expect.fail("no stroke");
      await new Promise((resolve) => {
        stopped.addEventListener("abort", resolve);
      });
    },
  );

  artists.prepare();
  artists.prepare();
  await vi.advanceTimersByTimeAsync(5000);
  expect(questions, "one picture waits").toHaveLength(1);

  const added = artists.add(view, "Visitor-1");

  await vi.advanceTimersByTimeAsync(limits.flyMs + 100);
  expect("writer" in (await added), "the pen is down").toBe(true);
  expect(questions).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(1000);

  const Drawn = object({
    sample: object({ at: tuple([number(), number()]), trail: array(unknown()) }),
  });

  const pen = seen.flatMap((text) => {
    const read = safeParse(Drawn, JSON.parse(text));

    return read.success && read.output.sample.trail.length > 1 ? [read.output.sample.at[0]] : [];
  });

  const steps = pen.slice(1).map((x, index) => x - (pen[index] ?? x));
  const full = steps.slice(1, -1);

  expect(full.length).toBeGreaterThan(3);
  expect(Math.max(...full) - Math.min(...full), "the same way in each step").toBeLessThan(1);

  const agent = await added;

  void artists.stop("writer" in agent ? agent.writer : "");
  expect(questions.map(({ aborted }) => aborted)).toEqual([true]);
});

test("when the prepared picture never begins, the agent asks for another one", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  let questions = 0;

  const { artists } = open(
    roomThat(() => new Promise(() => {})),
    async function* ask() {
      questions += 1;

      if (questions === 1) {
        await new Promise((resolve) => {
          setTimeout(resolve, 1000);
        });

        throw new Error("no answer in time");
      }

      yield readStroke("white open 0,0 400,0") ?? expect.fail("no stroke");
    },
  );

  artists.prepare();

  const added = artists.add(view, "Visitor-1");

  await vi.advanceTimersByTimeAsync(2000);
  expect("writer" in (await added)).toBe(true);
});

const isShared = (one: Box, other: Box) =>
  one !== other &&
  one.x < other.x + other.width &&
  other.x < one.x + one.width &&
  one.y < other.y + other.height &&
  other.y < one.y + one.height;

test("four agents that start at once never share a place, also before a stroke of theirs has arrived", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const { artists } = open(
    roomThat(() => new Promise(() => {})),
    line,
  );

  const places: Array<Box> = [];

  for (let agent = 0; agent < 4; agent += 1) {
    void artists.add(view, "Visitor-1", (place) => places.push(place));
  }

  await vi.advanceTimersByTimeAsync(20_000);
  expect(places).toHaveLength(4 * limits.pictures);

  expect(places.filter((one) => places.some((other) => isShared(one, other)))).toEqual([]);
});

test("a paused agent holds its pen still in the middle of a line, and only its person can pause it", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const { artists, seen } = open(
    roomThat(() => new Promise(() => {})),
    line,
  );

  const added = artists.add(view, "Visitor-1");

  await vi.advanceTimersByTimeAsync(limits.flyMs + limits.mostMoveMs + 200);

  const agent = await added;
  const writer = "writer" in agent ? agent.writer : expect.fail("no agent");

  const Pen = object({
    sample: object({ at: tuple([number(), number()]), trail: array(unknown()) }),
  });

  const pen = () => parse(Pen, JSON.parse(seen.at(-1) ?? "")).sample;

  expect(artists.pause(writer, "Visitor-2", true)).toBe(false);
  expect(artists.pause(writer, "Visitor-1", true)).toBe(true);
  await vi.advanceTimersByTimeAsync(50);

  const { at, trail } = pen();
  const told = seen.length;

  expect(trail.length, "in the middle of a line").toBeGreaterThan(1);
  await vi.advanceTimersByTimeAsync(pausedMs - 1000);
  artists.pause(writer, "Visitor-1", true);
  await vi.advanceTimersByTimeAsync(pausedMs - 1000);
  expect(pen()).toEqual({ at, trail });
  expect(seen.length, "others still see it").toBeGreaterThan(told);

  await vi.advanceTimersByTimeAsync(1000 + 50);

  const [x] = pen().at;

  expect(x).toBeGreaterThan(at[0]);
  expect(x - at[0], "it goes on by itself and does not jump ahead").toBeLessThan(40);
});
