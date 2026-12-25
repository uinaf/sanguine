import { openOn } from "@sanguine.build/client/inside";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { newDevice, newWires, welcome } from "../../client/test/harness.ts";
import { Around } from "../src/hooks.ts";
import { type UnsavedWork, useUnsaved } from "../src/react.ts";

const Task = defineNode("task", {
  fields: { title: field.string() },
  size: { width: 180, height: 80 },
});

const Plan = defineCanvas("plan", { nodes: [Task] });

test("a page has each change that was not saved until it is dropped or sent again", async () => {
  const window = new Window();

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const wires = newWires(newDevice());
  const open = await openOn(Plan, "plan", wires.tab);
  const root = createRoot(document.createElement("main"));
  let unsaved: ReadonlyArray<UnsavedWork> = [];

  const Reads = () => {
    unsaved = useUnsaved();

    return null;
  };

  onTestFinished(async () => {
    await act(async () => {
      root.unmount();
    });
    await open[Symbol.asyncDispose]();
    vi.unstubAllGlobals();
  });

  await act(async () => {
    root.render(createElement(Around, { value: open }, createElement(Reads)));
  });
  expect(unsaved).toEqual([]);

  await act(async () => {
    await open.edit(Task.create({ title: "Paint" }));
    await open.edit(Task.create({ title: "Sand" }));
  });

  const titles = () =>
    unsaved.map(({ work }) =>
      work.kind === "changes" ? work.changes[0]?.fields["title"] : undefined,
    );

  expect(titles()).toEqual(["Paint", "Sand"]);
  expect(unsaved[0]?.message).toBe("The canvas has not loaded yet.");

  await act(async () => {
    await unsaved[0]?.drop();
  });
  expect(titles()).toEqual(["Sand"]);

  const line = await wires.line(0);

  await act(async () => {
    line.tell(welcome(0));
    await open.loaded;
    void unsaved[0]?.sendAgain();
    await vi.waitFor(() => {
      expect(open.saveState().waiting).toBe(1);
    });
  });
  expect(titles()).toEqual([]);
});
