import { openOn } from "@sanguine.build/client/inside";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { entries, newDevice, newWires, welcome } from "../../client/test/harness.ts";
import { Plan, stored, Task, task } from "../../client/test/plan.ts";
import { Around } from "../src/hooks.ts";
import { type Hand, useHold } from "../src/react.ts";

test("a component holds its node, shows it, and lets go when it leaves the page", async () => {
  const window = new Window();

  vi.stubGlobal("window", window);
  vi.stubGlobal("document", window.document);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

  const wires = newWires(newDevice());
  const open = await openOn(Plan, "plan", wires.tab);
  const root = createRoot(document.createElement("main"));
  const shown: Array<boolean> = [];
  const hands: Array<Hand> = [];

  const Card = ({ id }: { id: ReturnType<typeof idOf> }) => {
    const hand = useHold({ id });

    hands.push(hand);
    shown.push(hand.isGranted);

    return null;
  };

  const idOf = (at: number) => open.list(Task)[at]?.id ?? expect.fail("no such task");

  onTestFinished(async () => {
    await open[Symbol.asyncDispose]();
    vi.unstubAllGlobals();
  });

  const line = await wires.line(0);

  line.tell(welcome(2));
  line.tell(entries(0, ...[task("one"), task("two")].map((each) => stored(each))));
  await open.loaded;

  const said = () =>
    line.said.flatMap(({ kind }) =>
      kind.case === "hold"
        ? [`${kind.value.over ? "over" : "hold"} ${kind.value.grab} ${kind.value.objectIds.join()}`]
        : [],
    );

  const show = (at: number) =>
    act(async () => {
      root.render(createElement(Around, { value: open }, createElement(Card, { id: idOf(at) })));
    });

  await show(0);
  await act(async () => {
    hands.at(-1)?.take();
    hands.at(-1)?.take();
  });

  const [first, second] = [idOf(0), idOf(1)];

  expect(said()).toEqual([`hold 1 ${first}`]);
  expect(shown.at(-1)).toBe(false);
  await act(async () => {
    line.tell({ case: "holdGranted", value: { grab: 1, lifeMs: 4000 } });
  });
  await vi.waitFor(() => {
    expect(shown.at(-1)).toBe(true);
  });
  await show(1);
  expect(shown.at(-1), "of the other node").toBe(false);
  await vi.waitFor(() => {
    expect(said()).toEqual([`hold 1 ${first}`, "over 1 "]);
  });
  await act(async () => {
    hands.at(-1)?.take();
  });
  await act(async () => {
    root.unmount();
  });
  await vi.waitFor(() => {
    expect(said().slice(2)).toEqual([`hold 2 ${second}`, "over 2 "]);
  });
});
