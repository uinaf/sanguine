import { type DrawingOptions, openDrawing } from "@sanguine.build/client/browser";
import { Window } from "happy-dom";
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import type { Frame } from "../src/editor/frame.ts";
import { Editor, type Room } from "../src/editor.ts";

vi.mock("@sanguine.build/client/browser", { spy: true });

vi.mock("../src/editor/frame.ts", () => ({
  Frame: ({ status, save }: Parameters<typeof Frame>[0]) =>
    createElement("button", { onClick: () => save(null, "ink") }, status),
}));

const opening = "Opening the drawing";
const failed = "The drawing did not open. Load the page again.";
const refusal = "This page has the drawing open already.";

type Opening = {
  readonly options: DrawingOptions;
  readonly resolve: () => Promise<void>;
  readonly reject: (problem: string) => Promise<void>;
  readonly saved: Array<string>;
  isClosed: boolean;
};

function newClient() {
  const openings: Array<Opening> = [];
  const owners = new Set<string | undefined>();

  vi.mocked(openDrawing).mockImplementation(async (options) => {
    const { id } = options;

    if (owners.has(id)) {
      throw new Error(refusal);
    }

    const gate = Promise.withResolvers<void>();

    const own: Opening = {
      ...{ options, saved: [], isClosed: false },
      resolve: () => act(async () => gate.resolve()),
      reject: (problem) => act(async () => gate.reject(new Error(problem))),
    };

    owners.add(id);
    openings.push(own);

    try {
      await gate.promise;
    } catch (error) {
      owners.delete(id);
      throw error;
    }

    return {
      ...{
        loaded: Promise.resolve(),
        marks: () => [],
        peers: () => [],
        here: () => [],
        unsaved: () => [],
      },
      ...{ drop: async () => {}, sendAgain: async () => {}, showPresence: () => {} },
      ...{ drags: () => new Map(), showDrag: () => {} },
      save: async (_, ink) => {
        own.saved.push(ink);
      },
      saveAll: async (changes) => {
        own.saved.push(...changes.map(({ ink }) => ink));
      },
      addAll: (inks) => {
        own.saved.push(...inks);

        return { ids: inks.map((_, at) => String(at)), saved: Promise.resolve() };
      },
      state: () => ({
        ...{ isSaved: true, waiting: 0, keeping: 0, why: null, canEdit: true, you: "ann" },
      }),
      close: () => {
        own.isClosed = true;
        owners.delete(id);
      },
    };
  });

  return openings;
}

function newPage() {
  const window = new Window();
  const reported: Array<string> = [];

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });

  return {
    reported,
    editor: (room: Room, key = "only") =>
      createElement(Editor, { key, room, report: ({ message }) => reported.push(message) }),
    root: () => {
      const main = document.createElement("main");
      const root = createRoot(main);
      const unmount = () => act(async () => root.unmount());

      onTestFinished(unmount);

      return {
        unmount,
        render: (node: ReactNode) => act(async () => root.render(node)),
        shown: () => [...main.querySelectorAll("button")].map((each) => each.textContent),
        draw: () => act(async () => main.querySelector("button")?.click()),
      };
    },
  };
}

const plain = (node: ReactNode) => node;
const strict = (node: ReactNode) => createElement(StrictMode, null, node);

test.each([
  { how: "plain", wrap: plain },
  { how: "Strict Mode", wrap: strict },
])("an editor that comes back waits for the opening it left ($how)", async ({ wrap }) => {
  const openings = newClient();
  const { editor, root, reported } = newPage();
  const [before, after] = [root(), root()];
  const [oldPass, newPass] = [async () => "old", async () => "new"];

  await before.render(wrap(editor({ id: "one", getPass: oldPass })));
  await before.unmount();
  await after.render(wrap(editor({ id: "one", getPass: newPass })));
  expect(after.shown()).toEqual([opening]);
  expect(openings).toHaveLength(1);

  await openings[0]?.resolve();
  expect(openings.map(({ options }) => options.getPass)).toEqual([oldPass, newPass]);
  expect(openings.map(({ isClosed }) => isClosed)).toEqual([true, false]);
  expect(after.shown()).toEqual([opening]);

  await openings[1]?.resolve();
  await after.draw();
  expect(after.shown()).toEqual(["Saved"]);
  expect(openings.map(({ saved }) => saved)).toEqual([[], ["ink"]]);
  expect(reported).toEqual([]);
});

test.each([
  { how: "plain", wrap: plain },
  { how: "Strict Mode", wrap: strict },
])("of several keyed replacements only the last one opens ($how)", async ({ wrap }) => {
  const openings = newClient();
  const { editor, root, reported } = newPage();
  const { render, shown } = root();

  for (const key of ["first", "second", "third"]) {
    await render(wrap(editor({ id: "one", nameOf: () => key }, key)));
  }

  expect(shown()).toEqual([opening]);
  await openings[0]?.resolve();
  expect(openings.map(({ isClosed }) => isClosed)).toEqual([true, false]);

  await render(wrap(editor({ id: "one" }, "fourth")));
  await openings[1]?.resolve();
  expect(openings.map(({ isClosed }) => isClosed)).toEqual([true, true, false]);

  await openings[2]?.resolve();
  expect(shown()).toEqual(["Saved"]);
  expect(reported).toEqual([]);
});

test("an opening that fails after its editor left does not fail the next one", async () => {
  const openings = newClient();
  const { editor, root, reported } = newPage();
  const { render, shown } = root();

  await render(editor({ id: "one" }, "first"));
  await render(editor({ id: "one" }, "second"));
  await openings[0]?.reject("the device takes too long to answer");
  await openings[1]?.resolve();
  expect(shown()).toEqual(["Saved"]);
  expect(reported).toEqual([]);
});

test("two editors at once are still refused, also after a third one left", async () => {
  const openings = newClient();
  const { editor, root, reported } = newPage();
  const { render, shown } = root();

  await render(editor({ id: "one" }, "gone"));
  await render([editor({ id: "one" }, "first"), editor({ id: "one" }, "second")]);
  await openings[0]?.resolve();
  expect(shown()).toEqual([opening, failed]);

  await openings[1]?.resolve();
  expect(shown()).toEqual(["Saved", failed]);
  expect(reported).toEqual([refusal]);
  expect(openings).toHaveLength(2);
});

test("a refused editor that leaves too does not hide the opening beside it", async () => {
  const openings = newClient();
  const { editor, root, reported } = newPage();
  const { render, shown } = root();

  await render([editor({ id: "one" }, "first"), editor({ id: "one" }, "second")]);
  expect(shown()).toEqual([opening, failed]);

  await render(editor({ id: "one" }, "third"));
  expect(shown()).toEqual([opening]);
  await openings[0]?.resolve();
  await openings[1]?.resolve();
  expect(shown()).toEqual(["Saved"]);
  expect(reported).toEqual([refusal]);
});

test("another drawing does not wait for the opening that was left", async () => {
  const openings = newClient();
  const { editor, root } = newPage();
  const { render, shown } = root();

  await render(editor({ id: "one" }, "first"));
  await render(editor({ id: "two" }, "second"));
  await openings[1]?.resolve();
  expect(shown()).toEqual(["Saved"]);
  await openings[0]?.resolve();
  expect(openings.map(({ isClosed }) => isClosed)).toEqual([true, false]);
});
