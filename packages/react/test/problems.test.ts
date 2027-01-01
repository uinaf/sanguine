import { type DrawingOptions, openDrawing } from "@sanguine.build/client/browser";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { Frame } from "../src/editor/frame.ts";
import { type Room, RoomEditor } from "../src/editor/room.ts";
import type { Unsaved } from "../src/editor/words.ts";

vi.mock("@sanguine.build/client/browser", { spy: true });

vi.mock("../src/editor/frame.ts", { spy: true });

const full = "Too many changes wait here. Send or drop some first.";
const slow = "The server did not take this change. Send it again.";

const refused = (id: string): Unsaved => ({
  ...{ status: "refused", code: "unavailable", canSendAgain: true, id, isOnDevice: true },
  ...{ message: "The server did not take this change.", next: "Send it again." },
  work: { kind: "changes", changes: [{ kind: "create", node: "", type: "stroke", fields: {} }] },
});

test("a custom device id leaves the default drawing address to the client", async () => {
  const { render } = await newEditor();

  expect(vi.mocked(openDrawing).mock.lastCall?.[0].id).toBe("one");
  expect(vi.mocked(openDrawing).mock.lastCall?.[0].url).toBeUndefined();
  await render({ id: "two", url: "/rooms/two" });
  expect(vi.mocked(openDrawing).mock.lastCall?.[0]).toMatchObject({ id: "two", url: "/rooms/two" });
});

test("a new pass waits for the previous opening to release the same drawing", async () => {
  const gate = Promise.withResolvers<void>();
  const { render, closed, reported, status } = await newEditor(gate.promise);

  await render({ id: "one", getPass: async () => "new" });
  await render({ id: "one", getPass: async () => "latest" });
  expect(closed).not.toHaveBeenCalled();
  await act(async () => gate.resolve());
  expect(reported).toEqual([]);
  expect(closed).toHaveBeenCalledTimes(1);
  expect(status()).toBe("Saved");
});

async function newEditor(opening = Promise.resolve()) {
  const window = new Window();
  const answers: Array<PromiseWithResolvers<void>> = [];
  const reported: Array<string> = [];
  let unsaved: ReadonlyArray<Unsaved> = [];
  let options: DrawingOptions | undefined;

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const ask = (): Promise<void> => {
    const answer = Promise.withResolvers<void>();

    answers.push(answer);

    return answer.promise;
  };

  const closed = vi.fn();
  const active = new Set<string | undefined>();

  vi.mocked(Frame).mockImplementation(({ notes }) => notes);
  vi.mocked(openDrawing).mockImplementation(async (given) => {
    if (active.has(given.id)) {
      throw new Error("drawing already open");
    }

    active.add(given.id);
    await opening;
    options = given;

    return {
      ...{
        loaded: Promise.resolve(),
        marks: () => [],
        peers: () => [],
        here: () => [],
        save: ask,
        saveAll: ask,
      },
      addAll: () => ({ ids: ["copy"], saved: ask() }),
      ...{ unsaved: () => unsaved, drop: ask, sendAgain: ask },
      state: () => ({
        ...{ isSaved: true, waiting: 0, keeping: 0, why: null, canEdit: true, you: "ann" },
      }),
      showPresence: () => {},
      ...{ drags: () => new Map(), showDrag: () => {} },
      close: () => {
        active.delete(given.id);
        closed();
      },
    };
  });

  const main = document.createElement("main");
  const root = createRoot(main);

  const render = (room: Room) =>
    act(async () => {
      root.render(
        createElement(RoomEditor, { room, report: ({ message }) => reported.push(message) }),
      );
    });

  onTestFinished(async () => {
    await act(async () => {
      root.unmount();
    });
    vi.unstubAllGlobals();
  });
  await render({ id: "one" });

  return {
    ...{ render, reported, closed },
    status: () => vi.mocked(Frame).mock.lastCall?.[0].status,
    alerts: () =>
      [...main.querySelectorAll('p[role="alert"], [role="alert"] p')].map((p) => p.textContent),
    draw: () =>
      act(async () => {
        vi.mocked(Frame).mock.lastCall?.[0].save(null, "ink");
      }),
    move: () =>
      act(async () => {
        vi.mocked(Frame).mock.lastCall?.[0].saveAll([
          { id: "a", ink: "one" },
          { id: "b", ink: "two" },
        ]);
      }),
    answer: (at: number, problem: string | null, list = unsaved) =>
      act(async () => {
        unsaved = list;
        options?.onChange();

        if (problem === null) {
          answers[at]?.resolve();
        } else {
          answers[at]?.reject(new Error(problem));
        }
      }),
    list: (next: ReadonlyArray<Unsaved>) =>
      act(async () => {
        unsaved = next;
        options?.onChange();
      }),
    click: (name: string) =>
      act(async () => {
        const button = [...main.querySelectorAll("button")].find((each) =>
          each.getAttribute("aria-label")?.startsWith(name),
        );

        expect(button, name).toBeDefined();
        button?.click();
      }),
  };
}

const listed = `Not saved: an erased stroke. ${slow}`;

test("a stroke that nothing else tells of stays until the person dismisses it", async () => {
  const { draw, answer, alerts, click, render, status } = await newEditor();

  await draw();
  await draw();
  await draw();
  await answer(0, full);
  await answer(1, null);
  expect(alerts()).toEqual([full]);
  expect(status()).toBe("Some changes could not be saved.");

  await answer(2, full);
  expect(alerts()).toEqual([`${full} (2 times)`]);

  await render({ id: "one", getPass: async () => "a pass" });
  expect(alerts()).toEqual([`${full} (2 times)`]);

  await click("Dismiss");
  expect(alerts()).toEqual([]);
  expect(status()).toBe("Saved");
});

test("a failure on the list is told once, and not again while it is sent again", async () => {
  const { draw, answer, alerts, click, list, reported } = await newEditor();

  await draw();
  await answer(0, slow, [refused("a")]);
  expect(alerts()).toEqual([listed]);
  expect(reported).toEqual([slow]);

  await click("Send again");
  await list([]);
  expect(alerts()).toEqual([]);

  await answer(1, slow, [refused("b")]);
  expect(alerts()).toEqual([listed]);
});

test("a new try forgets how the last one on the same work ended, and nothing else", async () => {
  const { draw, answer, alerts, click, list } = await newEditor();

  await draw();
  await answer(0, full);
  await list([refused("a"), refused("b")]);

  await click("Send again");
  await answer(1, "The canvas has not loaded yet.");
  expect(alerts()).toEqual([full, "The canvas has not loaded yet.", listed, listed]);

  await click("Send again");
  expect(alerts()).toEqual([full, listed, listed]);

  await answer(2, "The canvas has not loaded yet.");
  await list([refused("b")]);
  expect(alerts()).toEqual([full, listed]);
});

test("work that a failed action took off the list is not lost in silence", async () => {
  const { answer, alerts, click, list } = await newEditor();

  await list([refused("a")]);
  await click("Send again");
  await answer(0, full, []);
  expect(alerts()).toEqual([full]);
});

test("a move of several strokes that fails is one problem", async () => {
  const { move, answer, alerts, reported } = await newEditor();

  await move();
  await answer(0, full);
  expect(alerts()).toEqual([full]);
  expect(reported).toEqual([full]);
});
