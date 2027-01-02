import type { DrawingState, Peer } from "@sanguine.build/client/drawing";
import type { Mark } from "@sanguine.build/client/editor";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";

import { newLocalDrawing } from "../src/editor/local.ts";
import { describeState } from "../src/editor/words.ts";
import { PeerView } from "../src/editor/peer.ts";
import { Editor, Place, useEditor } from "../src/editor.ts";

const first: Mark = { id: "first", ink: "one", writer: "ann" };
const Lost = () => String(useEditor());
const inkOf = (marks: ReadonlyArray<Mark>) => marks.map(({ ink }) => ink);

test("undo and redo bring back what was drawn, changed and erased", () => {
  const drawing = newLocalDrawing([first]);

  drawing.save(null, "two");
  drawing.save("first", "changed");
  drawing.save("first", "");
  expect(inkOf(drawing.marks())).toEqual(["two"]);

  drawing.undo();
  expect(inkOf(drawing.marks())).toEqual(["changed", "two"]);
  drawing.undo();
  drawing.undo();
  expect(drawing.marks()).toEqual([first]);
  expect(drawing.canUndo()).toBe(false);

  drawing.redo();
  expect(inkOf(drawing.marks())).toEqual(["one", "two"]);
  drawing.save(null, "three");
  expect(drawing.canRedo()).toBe(false);
});

test("a change of several marks is one step to undo, and the app hears it once", () => {
  const drawing = newLocalDrawing([first, { ...first, id: "second" }]);
  const heard: Array<ReadonlyArray<string>> = [];

  drawing.subscribe(() => heard.push(inkOf(drawing.marks())));
  drawing.saveAll([
    { id: "first", ink: "moved" },
    { id: "second", ink: "" },
  ]);
  drawing.undo();
  expect(drawing.canUndo()).toBe(false);
  drawing.redo();
  expect(heard).toEqual([["moved"], ["one", "one"], ["moved"]]);

  drawing.saveAll([]);
  drawing.saveAll([{ id: "first", ink: "moved" }]);
  expect(heard).toHaveLength(3);
});

test("several new marks are one step to undo, with the ids that it gives", () => {
  const drawing = newLocalDrawing([first]);
  const ids = drawing.addAll(["two", "three"]);

  expect(drawing.marks().slice(1)).toEqual([
    { id: ids[0], ink: "two", writer: "you" },
    { id: ids[1], ink: "three", writer: "you" },
  ]);
  drawing.undo();
  expect(drawing.marks()).toEqual([first]);
  expect(drawing.canUndo()).toBe(false);
  expect(drawing.addAll([])).toEqual([]);
  expect(drawing.canRedo()).toBe(true);
});

test("empty ink in a group of copies leaves the local drawing and its redo alone", () => {
  const drawing = newLocalDrawing([first]);
  drawing.save(null, "two");
  drawing.undo();

  const before = drawing.marks();
  const heard: Array<ReadonlyArray<string>> = [];

  drawing.subscribe(() => heard.push(inkOf(drawing.marks())));
  drawing.save(null, "");

  expect(drawing.addAll(["three", "", "four"])).toEqual([]);
  expect(drawing.marks()).toBe(before);
  expect(drawing.canUndo()).toBe(false);
  drawing.redo();
  expect(heard).toEqual([["one", "two"]]);
});

test("a change of every mark looks at each mark once, and keeps the marks that stay", () => {
  let reads = 0;

  const marks = Array.from({ length: 300 }, (_, at): Mark => ({
    get id() {
      reads += 1;

      return String(at);
    },
    ...{ ink: "one", writer: "ann" },
  }));

  const drawing = newLocalDrawing(marks);
  const all = marks.map((_, at) => ({ id: String(at), ink: at % 3 === 0 ? "" : "two" }));

  drawing.saveAll(all.map(({ id }) => ({ id, ink: "one" })));
  expect(drawing.marks()).toBe(marks);
  expect([reads, drawing.canUndo()]).toEqual([300, false]);

  reads = 0;
  drawing.saveAll([...all.slice(1), { id: "gone", ink: "two" }]);
  expect(reads).toBeLessThanOrEqual(600);
  expect(drawing.marks()).toHaveLength(201);
  expect(drawing.marks()[0]).toBe(marks[0]);
  drawing.undo();
  expect(drawing.marks()).toBe(marks);
  expect(drawing.canUndo()).toBe(false);
});

test("a change that changes nothing is no step to undo", () => {
  const drawing = newLocalDrawing([first]);
  let heard = 0;

  const stop = drawing.subscribe(() => {
    heard += 1;
  });

  drawing.save("first", "one");
  drawing.save("gone", "ink");
  drawing.save(null, "");
  expect([heard, drawing.canUndo()]).toEqual([0, false]);

  drawing.save(null, "two");
  stop();
  drawing.save(null, "three");
  expect(heard).toBe(1);
  expect(new Set(drawing.marks().map(({ id }) => id)).size).toBe(3);
});

test("a server renders the editor with the chosen tools and the content of the app", () => {
  const html = renderToStaticMarkup(
    createElement(
      Editor,
      { tools: ["pen", "hand"], label: "Board", className: "mine" },
      createElement(Place, { x: 30, y: -40 }, "A card"),
    ),
  );

  expect(html).toContain('class="sanguine-editor mine"');
  expect(html).toContain('aria-label="Board"');
  expect(html.match(/aria-label="(?:Select|Pen|Arrow|Hand)" aria-pressed="\w+"/gu)).toEqual([
    'aria-label="Pen" aria-pressed="true"',
    'aria-label="Hand" aria-pressed="false"',
  ]);
  expect(html).toContain('style="left:30px;top:-40px">A card');
});

test("a component outside of an editor hears what it needs", () => {
  expect(() => renderToStaticMarkup(createElement(Lost))).toThrow(
    "This component needs an <Editor> around it.",
  );
});

test("the cursor of a peer has a name only when the app gives one", () => {
  const peer: Peer = {
    ...{ tab: "tab", writer: "w-17", color: "red", isPaused: false },
    ...{ at: { x: 3, y: -4 }, trail: [] },
  };

  const shown = (name?: string) => renderToStaticMarkup(createElement(PeerView, { peer, name }));

  expect(shown("Ann")).toContain('<span class="sanguine-name">Ann</span>');
  expect(shown()).toContain("sanguine-cursor");
  expect(shown()).not.toContain("w-17");
  expect(shown("")).not.toContain("sanguine-name");
});

test("it says that all is saved only when it is", () => {
  const now: DrawingState = {
    isSaved: true,
    waiting: 0,
    keeping: 0,
    why: null,
    canEdit: true,
    you: "ann",
  };

  const say = (other: Partial<DrawingState>, isLoaded = true) =>
    describeState({ now: { ...now, ...other }, isLoaded, unsaved: [] });

  expect(say({})).toBe("Saved");
  expect(say({ isSaved: false })).toBe("Checking what is saved");
  expect(say({ isSaved: false, waiting: 1, keeping: 1, why: "offline" })).toBe(
    "No connection. 1 change is not saved yet. Saving to this device…",
  );
  expect(say({ isSaved: false, waiting: 1, why: "offline" })).toBe(
    "No connection. 1 change is not saved yet. Kept on this device.",
  );
  expect(say({ isSaved: false, waiting: 2 })).toBe("2 changes are not saved yet.");
  expect(say({ isSaved: false, waiting: 1, why: "storage_full" })).toBe(
    "The server has no space left. 1 change is not saved yet.",
  );
  expect(say({ why: "view_only" })).toBe("You can only look at this drawing.");
  expect(say({}, false)).toBe("The drawing is not open yet.");
});
