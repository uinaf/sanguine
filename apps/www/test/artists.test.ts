import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openArtists } from "../worker/artists.ts";
import { artists as limits } from "../worker/limits.ts";
import { readStroke } from "../worker/sketch.ts";
import { openPresence } from "../worker/presence.ts";

type Options = Parameters<typeof openArtists>[0];

const view = { x: 0, y: 0, width: 800, height: 600 };
const gone = expect.stringContaining('"sample":null');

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
  const writers: Array<string> = [];

  const { artists, seen, asked } = open((writer) => {
    writers.push(writer);

    return new Promise(() => {});
  });

  const added = artists.add(view, "Visitor-1");

  expect(asked.map(({ aborted }) => aborted)).toEqual([false]);
  await artists.stop(writers[0] ?? expect.fail("no agent"));
  expect(asked.map(({ aborted }) => aborted)).toEqual([true]);
  expect(await added).toEqual({ why: "failed" });
  await expect.poll(() => seen.at(-1)).toEqual(gone);
});

test("an agent that cannot open the drawing leaves, and its cursor goes", async () => {
  const { artists, seen, asked } = open(() => Promise.reject(new Error("the room is down")));

  expect(await artists.add(view, "Visitor-1")).toEqual({ why: "failed" });
  expect(asked.map(({ aborted }) => aborted)).toEqual([true]);
  await expect.poll(() => seen.at(-1)).toEqual(gone);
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

test("the agents of somebody who is removed stop, and those of others go on", () => {
  const { artists, asked } = open(() => new Promise(() => {}));

  void artists.add(view, "Visitor-1");
  void artists.add(view, "Visitor-2");
  artists.stopAllOf("Visitor-1");

  expect(asked.map(({ aborted }) => aborted)).toEqual([true, false]);
});

test.each(["refused", "never answered"])(
  "a last stroke that is %s is not called done",
  async (how) => {
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });

    const { artists } = open(
      async () => ({
        ...{ loaded: Promise.resolve(), list: () => [] },
        edit: () =>
          how === "refused" ? Promise.reject(new Error("no room for it")) : new Promise(() => {}),
        [Symbol.asyncDispose]: async () => {},
      }),
      async function* ask() {
        yield readStroke("white open 0,0 400,400") ?? expect.fail("no stroke");
      },
    );

    const added = artists.add(view, "Visitor-1");

    await vi.advanceTimersByTimeAsync(60_000);

    const agent = await added;

    expect("over" in agent && (await agent.over)).toBe("unsaved");
  },
);
