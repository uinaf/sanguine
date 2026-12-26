import { defineCanvas, defineNode, field, type NodeOf } from "@sanguine.build/core/define";
import { openOn } from "@sanguine.build/client/inside";
import { ReconnectReason } from "@sanguine.build/proto/v1";
import { Window } from "happy-dom";
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { entries, newDevice, newWires, welcome } from "../../client/test/harness.ts";
import { bytesOf, created, deleted, entry, fieldSet, object } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { offlineAfterMs } from "../src/budget.ts";
import type { Opened } from "../src/hooks.ts";
import {
  LiveCanvas,
  useCanvas,
  useLeftOut,
  useNode,
  useNodes,
  useSaveState,
} from "../src/react.ts";
import { newShare } from "../src/share.ts";
import { Shown } from "../src/shown.ts";

const Task = defineNode("task", {
  fields: { title: field.string(), week: field.whole({ min: 1, max: 53 }) },
  defaults: { week: 1 },
  size: { width: 180, height: 80 },
});

const Note = defineNode("note", {
  fields: { text: field.string() },
  size: { width: 100, height: 100 },
});

const Plan = defineCanvas("plan", { nodes: [Task, Note] });
const Other = defineCanvas("other", { nodes: [Note] });

const Stranger = defineNode("stranger", { fields: {}, size: { width: 1, height: 1 } });

const px = 64;

const task = (id: string, title: string, x = 0, y = 0) =>
  created(id, { width: 180 * px, height: 80 * px, title, week: 10 }, "task", {
    ...{ x: x * px, y: y * px },
  });

const note = (id: string, text: string) =>
  created(id, { width: 100 * px, height: 100 * px, text }, "note");

const stored = (number: number, ...changes: Parameters<typeof entry>[2]) =>
  bytesOf(entry(`S${number}/s`, "ann", changes));

const savedTask = (title: string): Parameters<typeof object>[1] => ({
  height: [80 * px, "ann"],
  title: [title, "ann"],
  week: [10, "ann"],
  width: [180 * px, "ann"],
});

const style = (element: Element | null | undefined) => element?.getAttribute("style");

const Count = () => `${useNodes(Task).length} tasks`;

const One = ({ id }: { id: NodeOf<typeof Task>["id"] }) => useNode(Task, id)?.title;

const All = () => {
  const late = useNodes(Task, ({ week }) => week > 15);
  const [first] = useCanvas(Plan).list(Task);

  return [
    JSON.stringify([late.length, useLeftOut(), useSaveState().state]),
    first && createElement(One, { key: "one", id: first.id }),
    ".",
  ];
};

const Counts = () => JSON.stringify([useLeftOut(Task), useLeftOut(Note), useLeftOut()]);

type Options = { readonly children?: ReactNode; readonly isStrict?: boolean };

async function newPage({ children, isStrict = false }: Options = {}) {
  const window = new Window();
  const rendered: Array<string> = [];
  const problems: Array<string> = [];
  const wires: Array<ReturnType<typeof newWires>> = [];
  const events: Array<string> = [];

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const place = document.createElement("main");
  const root = createRoot(place, { onUncaughtError: () => {} });

  const TaskCard = ({ node }: { node: NodeOf<typeof Task> }) => {
    rendered.push(node.id);

    return `${node.title}, week ${node.week}`;
  };

  const open = async (): Promise<Opened> => {
    const each = newWires(newDevice());
    const at = wires.push(each) - 1;

    events.push(`open ${at}`);

    const canvas = await openOn(Plan, "plan", each.tab);

    return {
      ...canvas,
      [Symbol.asyncDispose]: async () => {
        await canvas[Symbol.asyncDispose]();
        events.push(`closed ${at}`);
      },
    };
  };

  const views = new Map(
    Object.entries({
      task: TaskCard,
      note: ({ node }: { node: NodeOf<typeof Note> }) => node.text,
    }),
  );

  const share = newShare<Opened>();

  const partOf = (key: string) =>
    createElement(
      Shown,
      {
        key,
        ...{ views, use: () => share({ id: "plan", key: key.split(" ")[0] ?? "" }, open) },
        report: ({ message }) => void problems.push(message),
      },
      children,
    );

  const show = (...keys: Array<string>) =>
    act(async () => {
      root.render(isStrict ? createElement(StrictMode, null, keys.map(partOf)) : keys.map(partOf));
    });

  const leave = () =>
    act(async () => {
      root.unmount();
    });

  onTestFinished(async () => {
    await leave();
    vi.unstubAllGlobals();
  });
  await show("same");

  const load = async (...logged: Array<Uint8Array>) => {
    const line = await wires.at(-1)?.line(0);

    await act(async () => {
      line?.tell(welcome(logged.length));

      if (logged.length > 0) {
        line?.tell(entries(0, ...logged));
      }

      await vi.waitFor(() => {
        expect(place.querySelectorAll("[role=status]").length).toBe(0);
      });
    });

    return async (after: number, ...more: Array<Uint8Array>) => {
      await act(async () => {
        line?.tell(entries(after, ...more));
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
      });
    };
  };

  return { place, rendered, problems, wires, events, load, leave, show };
}

test("a page counts what does not fit for one type, and for all", async () => {
  const page = await newPage({ children: createElement(Counts) });

  await page.load(
    stored(
      1,
      created("late", { width: 180 * px, height: 80 * px, title: "Paint", week: 54 }, "task"),
      ...["odd", "other"].map((id) =>
        created(id, { width: 100 * px, height: 100 * px, text: 1 }, "note"),
      ),
    ),
  );
  expect(page.place.textContent).toBe("[1,2,3]");
});

test("a page shows nothing of the canvas before all of it is there", async () => {
  const page = await newPage({ children: createElement(Count) });

  expect(page.place.textContent).toBe("Opening the canvas");

  await page.load(stored(1, task("a", "Paint")));

  expect(page.place.textContent).toBe("1 tasksPaint, week 10");
});

test("a page without a connection says so, but not at once", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const page = await newPage();

  await act(() => vi.advanceTimersByTimeAsync(offlineAfterMs - 1));
  expect(page.place.textContent).toBe("Opening the canvas");
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(page.place.textContent).toBe("No connection. The canvas opens as soon as there is one.");
});

test("a slow canvas with a connection does not say that there is none", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const page = await newPage();
  const line = await page.wires[0]?.line(0);

  await act(async () => {
    line?.tell(welcome(2));
    await settle();
  });
  await act(() => vi.advanceTimersByTimeAsync(2 * offlineAfterMs));
  expect(page.place.textContent).toBe("Opening the canvas");
});

test("a page that is too old asks for a reload before its canvas has loaded", async () => {
  const page = await newPage();
  const line = await page.wires[0]?.line(0);

  await act(async () => {
    line?.tell({ case: "reconnect", value: { reason: ReconnectReason.pageTooOld } });
    await settle();
  });
  expect(page.place.textContent).toBe("This page is too old for its server. Load it again.");
});

test("a change renders only the node that changed", async () => {
  const page = await newPage();
  const send = await page.load(stored(1, task("a", "Paint"), task("b", "Sand"), note("n", "Hi")));

  expect(page.rendered.toSorted()).toEqual(["a", "b"]);
  page.rendered.length = 0;

  await send(1, stored(2, fieldSet("b", "week", 20, 10, "ann")));

  expect(page.rendered).toEqual(["b"]);
  expect(page.place.textContent).toBe("Paint, week 10Sand, week 20Hi");

  await send(2, stored(3, deleted(object("a", savedTask("Paint"), "task"))));

  expect(page.problems.concat(page.wires.flatMap((each) => each.problems))).toEqual([]);
  expect(page.rendered).toEqual(["b"]);
  expect(page.place.textContent).toBe("Sand, week 20Hi");
});

test("a node left of the start moves the board, so that a page can scroll to it", async () => {
  const page = await newPage();

  await page.load(stored(1, task("a", "Paint", -50, -20), task("b", "Sand", 200, 100)));

  const board = page.place.firstElementChild;

  expect(style(board)).toBe("position: relative; width: 430px; height: 200px;");
  expect(style(board?.firstElementChild)).toBe("position: absolute; left: 50px; top: 20px;");
  expect(style(board?.firstElementChild?.firstElementChild)).toBe(
    "position: absolute; left: -50px; top: -20px; width: 180px; height: 80px;",
  );
});

test("each hook gives what the canvas has, and follows it", async () => {
  const page = await newPage({ children: createElement(All) });
  const says = () => page.place.textContent.split(".")[0];
  const send = await page.load(stored(1, task("a", "Paint")));

  expect(says()).toBe('[0,0,"saved"]Paint');
  await send(
    1,
    stored(
      2,
      fieldSet("a", "week", 20, 10, "ann"),
      fieldSet("a", "title", "Sand", "Paint", "ann"),
      created("odd", { x: 0 }, "task"),
    ),
  );
  expect(says()).toBe('[1,1,"saved"]Sand');
});

test("strict mode opens its second canvas only after the first is closed", async () => {
  const page = await newPage({ isStrict: true });

  await page.load(stored(1, task("a", "Paint")));
  expect(page.place.textContent).toBe("Paint, week 10");
  expect(page.events).toEqual(["open 0", "closed 0", "open 1"]);
  await page.leave();
  expect(page.events.slice(3)).toEqual(["closed 1"]);
  expect(page.problems).toEqual([]);
});

test("two parts of a page share one open canvas, and the last one closes it", async () => {
  const page = await newPage();

  await page.show("same", "same again");
  await page.load(stored(1, task("a", "Paint")));
  expect(page.place.textContent).toBe("Paint, week 10Paint, week 10");
  await page.show("same again");
  expect(page.place.textContent).toBe("Paint, week 10");
  expect(page.events).toEqual(["open 0"]);
  await page.show();
  expect(page.events).toEqual(["open 0", "closed 0"]);
  await page.show("same");
  await page.load(stored(1, task("a", "Sand")));
  expect(page.place.textContent).toBe("Sand, week 10");
  expect(page.events.slice(2)).toEqual(["open 1"]);
});

test("another canvas with the same id does not open beside the first, and the page says why", async () => {
  const page = await newPage();

  await page.show("same", "other");
  expect(page.problems).toEqual([
    "This page shows the canvas plan already, with another definition or address. Give this one another id.",
  ]);
  expect(page.events).toEqual(["open 0"]);
  await page.show("other");
  expect(page.events).toEqual(["open 0", "closed 0"]);
  await page.show();
  await page.show("other");
  expect(page.events).toEqual(["open 0", "closed 0", "open 1"]);
});

test("a new definition or core address opens the canvas again, and the same ones do not", async () => {
  const window = new Window();
  const problems: Array<string> = [];

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("location", { href: "http://localhost/" });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const root = createRoot(document.createElement("main"));

  onTestFinished(async () => {
    await act(async () => {
      root.unmount();
    });
    vi.unstubAllGlobals();
  });

  const show = async (canvas: typeof Other, coreUrl?: string) => {
    await act(async () => {
      root.render(
        createElement(LiveCanvas<typeof Other>, {
          ...{ canvas, views: { note: () => null } },
          ...(coreUrl === undefined ? null : { coreUrl }),
          report: ({ name }) => void problems.push(name),
        }),
      );
    });
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    });
  };

  await show(Other);
  expect(problems).toEqual(["DeviceUnavailable"]);
  await show(Other);
  expect(problems).toHaveLength(1);

  const again = defineCanvas("other", { nodes: [Note] });

  await show(again);
  expect(problems).toHaveLength(2);
  await show(again, "/core.wasm");
  expect(problems).toHaveLength(3);
});

test("a hook without a canvas around it says what is missing", () => {
  expect(() => renderToStaticMarkup(createElement(Count))).toThrow(
    "This component needs a <LiveCanvas> around it.",
  );
});

test("a hook for another canvas, or for a type that the canvas does not have, says so", async () => {
  const said: Array<string> = [];

  const Wrong = () => {
    for (const use of [() => useCanvas(Other), () => useNodes(Stranger)]) {
      try {
        use();
      } catch (error) {
        said.push(Error.isError(error) ? error.message : "no error");
      }
    }

    return null;
  };

  const page = await newPage({ children: createElement(Wrong) });

  await page.load(stored(1, task("a", "Paint")));

  expect(new Set(said)).toEqual(
    new Set([
      "The <LiveCanvas> around this shows plan, not other.",
      "plan has no stranger nodes. Add that type to nodes in defineCanvas.",
    ]),
  );
});
