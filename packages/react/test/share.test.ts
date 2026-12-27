import { type CanvasOptions, openCanvas as openInBrowser } from "@sanguine.build/client/browser";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { Window } from "happy-dom";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openOn } from "../../client/src/inside.ts";
import { newDevice, newWires } from "../../client/test/harness.ts";
import type { Opened } from "../src/hooks.ts";
import { LiveCanvas } from "../src/react.ts";

vi.mock("@sanguine.build/client/browser", { spy: true });

const Task = defineNode("task", {
  fields: { title: field.string() },
  size: { width: 10, height: 10 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });

const views = { task: () => null };
const ann = async () => "ann";
const bob = async () => "bob";

const opened = async (place: string): Promise<Opened> => {
  const canvas = await openOn(Plan, "plan", newWires(newDevice()).tab);
  const dispose = canvas[Symbol.asyncDispose].bind(canvas);

  Object.defineProperty(canvas, Symbol.asyncDispose, {
    value: async () => {
      events.push(`closed ${place}`);
      await dispose();
    },
  });

  return canvas;
};

let events: Array<string> = [];

function newDocument() {
  const window = new Window();

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const place = document.createElement("main");
  const root = createRoot(place, { onUncaughtError: () => {} });

  onTestFinished(async () => {
    await act(async () => {
      root.unmount();
    });
    vi.unstubAllGlobals();
  });

  return { place, root };
}

const render = (root: ReturnType<typeof createRoot>, element: ReactNode) =>
  act(async () => {
    root.render(element);
  });

const passed: Array<CanvasOptions["getPass"]> = [];

function useOpen(open: (options?: CanvasOptions) => Promise<Opened>) {
  passed.length = 0;
  events = [];

  let made = 0;

  vi.mocked(openInBrowser).mockReset();
  vi.mocked(openInBrowser).mockImplementation((_, options) => {
    const at = (made += 1) - 1;

    passed.push(options?.getPass);
    events.push(`open ${at}`);

    return open(options);
  });
}

const canvas = (
  name: string,
  getPass?: CanvasOptions["getPass"],
  key?: string,
  report: (problem: Error) => void = () => {},
) =>
  createElement(LiveCanvas<typeof Plan>, {
    ...{ canvas: Plan, views, id: name, url: `/${name}`, report },
    ...(getPass === undefined ? null : { getPass }),
    ...(key === undefined ? null : { key }),
  });

test("shared views report a failed join, and a later view opens again", async () => {
  const { place, root } = newDocument();
  const opening = Promise.withResolvers<Opened>();
  const problems: Array<string> = [];

  useOpen(() => (events.length === 1 ? opening.promise : opened("next")));

  const report = ({ message }: Error) => {
    problems.push(message);
  };

  await render(
    root,
    [0, 1].map((at) =>
      createElement(LiveCanvas<typeof Plan>, {
        key: at,
        ...{ canvas: Plan, views, id: "failed", url: "/failed", report },
      }),
    ),
  );
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0"]);
  });
  await act(async () => {
    opening.reject(new Error("no pass"));
    await Promise.resolve();
  });
  await vi.waitFor(() => {
    expect(place.textContent).toBe(
      "The canvas did not open. Load the page again.The canvas did not open. Load the page again.",
    );
  });
  expect(problems).toEqual(["no pass", "no pass"]);

  await act(async () => {
    root.unmount();
  });
  const again = newDocument().root;

  await render(again, canvas("failed"));
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0", "open 1"]);
  });
});

test("a view that leaves before its shared open settles closes it before the next view opens", async () => {
  const { root } = newDocument();
  const first = Promise.withResolvers<Opened>();

  useOpen(() => (events.length === 1 ? first.promise : opened("second")));

  await render(root, canvas("early"));
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0"]);
  });
  await act(async () => {
    root.unmount();
  });

  const next = newDocument().root;

  await render(next, canvas("early"));
  await act(async () => {
    await Promise.resolve();
  });
  expect(events).toEqual(["open 0"]);

  await act(async () => {
    first.resolve(await opened("first"));
  });
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0", "closed first", "open 1"]);
  });
});

test("an account change reopens one shared canvas for all views", async () => {
  const { root } = newDocument();

  useOpen(() => opened(`open ${events.length - 1}`));

  await render(root, [canvas("account", ann, "one"), canvas("account", ann, "two")]);
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0"]);
  });
  expect(passed).toEqual([ann]);

  await render(root, [canvas("account", bob, "one"), canvas("account", bob, "two")]);
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0", "closed open 0", "open 1"]);
  });
  expect(passed).toEqual([ann, bob]);
});

test("a staggered account change recovers every view without sharing across accounts", async () => {
  const { place, root } = newDocument();
  const problems: Array<string> = [];

  const report = ({ message }: Error) => {
    problems.push(message);
  };

  useOpen(() => opened(`open ${events.length - 1}`));

  await render(root, [
    canvas("staggered", ann, "one", report),
    canvas("staggered", ann, "two", report),
  ]);
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0"]);
  });
  expect(passed).toEqual([ann]);

  await render(root, [
    canvas("staggered", bob, "one", report),
    canvas("staggered", ann, "two", report),
  ]);
  await act(async () => {
    await Promise.resolve();
  });
  expect(events).toEqual(["open 0"]);
  expect(passed).toEqual([ann]);
  expect(problems).toEqual([]);

  await render(root, [
    canvas("staggered", bob, "one", report),
    canvas("staggered", bob, "two", report),
  ]);
  await vi.waitFor(() => {
    expect(events).toEqual(["open 0", "closed open 0", "open 1"]);
  });
  expect(passed).toEqual([ann, bob]);
  expect(problems).toEqual([]);
  expect(place.textContent).toBe("Opening the canvasOpening the canvas");
});
