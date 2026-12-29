import { afterEach, expect, test, vi } from "vite-plus/test";
import { drawings } from "./jumps.ts";

const writer = "Visitor-12345678";
const id = (position: number) => position.toString(16).padStart(32, "0");

afterEach(() => {
  vi.unstubAllGlobals();
});

test("keep twenty locations and leave a moved mark at its first confirmed position", () => {
  let saved: string | null = null;
  vi.stubGlobal("localStorage", {
    getItem: () => saved,
    setItem(_key: string, value: string) {
      saved = value;
    },
  });
  const marks = new Set<string>();
  const jumps = drawings();
  jumps.update(writer, 0, new Set());

  for (let position = 1; position <= 23; position++) {
    marks.add(id(position));
    jumps.update(writer, position, new Set(marks));
  }

  jumps.update(writer, 24, marks);

  const expected = Array.from({ length: 20 }, (_, index) => {
    const position = 23 - index;

    return { id: id(position), writer, position };
  });

  expect(jumps.list()).toEqual(expected);
  const reopened = drawings();
  reopened.update(writer, 30, marks);
  expect(reopened.list()).toEqual(expected);
  reopened.update("Visitor-abcdef00", 30, marks);
  expect(reopened.list()).toEqual([]);
});

test("a malformed record and full storage leave new jumps available in the tab", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => JSON.stringify([{ id: id(1), writer, position: 1, ink: "unexpected" }]),
    setItem() {
      throw new Error("Full");
    },
  });
  const jumps = drawings();
  jumps.update(writer, 1, new Set([id(1)]));
  expect(jumps.list()).toEqual([]);
  jumps.update(writer, 2, new Set([id(1), id(2)]));
  jumps.update(writer, 3, new Set([id(1), id(2), id(3)]));
  expect(jumps.temporary()).toBe(true);
  expect(jumps.list()).toEqual([
    { id: id(3), writer, position: 3 },
    { id: id(2), writer, position: 2 },
  ]);
});
