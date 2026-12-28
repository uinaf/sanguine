import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { z } from "astro/zod";
import type { Page } from "playwright";

const ink = z.object({
  d: z.string().min(1),
  color: z.enum(["red", "white"]),
  width: z.number().positive(),
  x: z.number(),
  y: z.number(),
});

const receipt = z.object({
  marks: z.array(z.object({ id: z.string().min(1), writer: z.string(), ink: z.string() })),
  undos: z.literal(1),
});

type Mark = { id: string; writer: string; ink: z.infer<typeof ink> | null };

export async function picture(page: Page, fallback = false) {
  const selector = fallback
    ? "#fallback svg path"
    : "#paper g[data-mark][data-writer] path[data-ink]";

  const paths = await page.evaluate(
    (query) =>
      Array.from(document.querySelectorAll<SVGPathElement>(query), (node) => {
        if (
          !node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) ||
          !node.getTotalLength()
        ) {
          throw new Error(`Invisible stroke: ${node.outerHTML}`);
        }

        const group = node.closest("g");
        const matrix = group?.transform.baseVal.getItem(0).matrix;
        const style = getComputedStyle(node);

        return {
          id: group?.getAttribute("data-mark") ?? "",
          writer: group?.getAttribute("data-writer") ?? "",
          ink: {
            d: node.getAttribute("d"),
            color:
              style.stroke === "rgb(220, 31, 58)"
                ? "red"
                : style.stroke === "rgb(248, 248, 248)"
                  ? "white"
                  : style.stroke,
            width: Number.parseFloat(style.strokeWidth),
            x: matrix?.e ?? 0,
            y: matrix?.f ?? 0,
          },
        };
      }),
    selector,
  );

  const marks = paths.map((mark) => ({ ...mark, ink: ink.parse(mark.ink) }));

  if (!fallback) {
    assert.equal(
      new Set(marks.map((mark) => mark.id)).size,
      marks.length,
      "Duplicate visible stroke",
    );
    assert.ok(marks.every((mark) => mark.id && mark.writer));
  }

  return marks;
}

export type Picture = Awaited<ReturnType<typeof picture>>;

export function check(where: string, actual: Array<Mark>, expected: Array<Mark>) {
  const byId = new Map(actual.map((mark) => [mark.id, mark]));

  for (const mark of expected) {
    const found = byId.get(mark.id);
    assert.deepEqual(
      found,
      mark,
      `${where}: ${mark.id} expected ${JSON.stringify(mark)}, got ${found ? JSON.stringify(found) : "missing"}`,
    );
  }

  assert.equal(actual.length, expected.length, where);
}

export async function verifyDownload(path: string, saved: Picture, red?: string) {
  const { marks } = receipt.parse(JSON.parse(await readFile(path, "utf8")));

  const actual = marks.map((mark) => ({
    ...mark,
    ink: mark.ink === "" ? null : ink.parse(JSON.parse(mark.ink)),
  }));

  const expected = saved.map((mark) =>
    mark.writer === "Planner" ? { ...mark, ink: null, writer: "Setup" } : mark,
  );

  const edited = saved.find((mark) => mark.writer === "You");
  assert.ok(edited);
  const where = "Reopened journal";
  check(where, actual, expected);

  if (red === "missing") {
    check(
      where,
      actual.filter((mark) => mark.id !== edited.id),
      expected,
    );
  }

  if (red === "writer") {
    check(
      where,
      actual.map((mark) => (mark.id === edited.id ? { ...mark, writer: "Planner" } : mark)),
      expected,
    );
  }
}
