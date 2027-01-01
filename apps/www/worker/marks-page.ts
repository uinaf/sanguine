import {
  type InferOutput,
  finite,
  minValue,
  number,
  object,
  parseJson,
  picklist,
  pipe,
  regex,
  safeParse,
  string,
} from "valibot";

import type { HiddenMark } from "./marks.ts";
import { button, escaped, ownerHtml } from "./owner-page.ts";

export type ShownMark = { readonly id: string; readonly ink: string; readonly writer: string };

const coordinate = pipe(number(), finite());

const Ink = pipe(
  string(),
  parseJson(),
  object({
    d: pipe(string(), regex(/^[\s\d.,+a-z-]+$/iu)),
    ...{ x: coordinate, y: coordinate, width: pipe(coordinate, minValue(0)) },
    color: picklist(["white", "red"]),
  }),
);

type Ink = InferOutput<typeof Ink>;

const colors = { white: "#fff", red: "#f33" };
const room = 24;

function read<Mark extends ShownMark>(marks: ReadonlyArray<Mark>) {
  return marks.flatMap((mark) => {
    const { success, output } = safeParse(Ink, mark.ink);

    return success ? [{ ...mark, drawn: output }] : [];
  });
}

function cornersOf({ d, x, y }: Ink): ReadonlyArray<readonly [number, number]> {
  let [left, top] = [0, 0];

  return [...d.matchAll(/(?<kind>[a-z])(?<rest>[^a-z]*)/giu)].map(({ groups }) => {
    const kind = groups?.["kind"] ?? "";
    const numbers = (groups?.["rest"]?.match(/-?[\d.]+/gu) ?? []).map(Number);
    const isNear = kind === kind.toLowerCase();

    if (kind.toUpperCase() === "H") {
      left = (isNear ? left : 0) + (numbers.at(-1) ?? 0);
    } else if (kind.toUpperCase() === "V") {
      top = (isNear ? top : 0) + (numbers.at(-1) ?? 0);
    } else if (numbers.length > 1) {
      left = (isNear ? left : 0) + (numbers.at(-2) ?? 0);
      top = (isNear ? top : 0) + (numbers.at(-1) ?? 0);
    }

    return [x + left, y + top] as const;
  });
}

function boxOf(inks: ReadonlyArray<Ink>): string {
  const corners = inks.flatMap(cornersOf);
  const least = (at: 0 | 1) => corners.reduce((low, each) => Math.min(low, each[at]), Infinity);
  const most = (at: 0 | 1) => corners.reduce((high, each) => Math.max(high, each[at]), -Infinity);
  const [left, top] = [least(0) - room, least(1) - room];

  return [left, top, most(0) + room - left, most(1) + room - top].join(" ");
}

function pathOf({ d, x, y, width, color }: Ink, opacity = 1): string {
  return `<path d="${escaped(d)}" transform="translate(${x} ${y})" stroke="${colors[color]}" stroke-width="${width}" opacity="${opacity}"/>`;
}

const hitOf = ({ d, x, y, width }: Ink): string =>
  `<path class="hit" d="${escaped(d)}" transform="translate(${x} ${y})" stroke-width="${width + 20}"/>`;

const picture = (inks: ReadonlyArray<Ink>, inside: string): string =>
  `<svg viewBox="${boxOf(inks)}" role="img" aria-label="The drawing">${inside}</svg>`;

const nextOf = ({ state, id }: HiddenMark): string =>
  ({
    hiding: `Hidden, but open pages can still show it. ${button("hide", "mark", id, "Try again")}`,
    hidden: button("show", "mark", id, "Show again"),
    showing: `Not everybody sees it again yet. ${button("show", "mark", id, "Try again")}`,
  })[state];

const kept =
  "<p>Nobody gets a hidden mark from the server any more. A copy stays in the storage and its backups, so that you can show it again. What somebody has saved or photographed stays with them.</p>";

/** `asked` is the mark that the owner has tapped. */
export function marksPage(
  shown: ReadonlyArray<ShownMark>,
  hidden: ReadonlyArray<HiddenMark>,
  asked: string | null,
): Response {
  const marks = read(shown);
  const mark = marks.find(({ id }) => id === asked);

  if (mark !== undefined) {
    return ownerHtml(
      "Hide this mark?",
      `${picture([mark.drawn], pathOf(mark.drawn))}<p>By <b>${escaped(mark.writer)}</b>. It goes from every page at once.</p>${kept}${button("hide", "mark", mark.id, "Hide it from everybody")}<p><a href="/owner/marks">Cancel</a></p>`,
    );
  }

  const links = marks.map(
    ({ id, drawn, writer }) =>
      `<a href="/owner/marks?mark=${encodeURIComponent(id)}" aria-label="A mark by ${escaped(writer)}">${pathOf(drawn)}${hitOf(drawn)}</a>`,
  );

  const rows = read(hidden).map(
    (each) =>
      `<li>By <b>${escaped(each.writer)}</b>${picture([each.drawn], pathOf(each.drawn, 0.6))}${nextOf(each)}`,
  );

  const all =
    marks.length === 0
      ? "<p>The drawing is empty.</p>"
      : `<p>Tap a mark to hide it.</p>${picture(
          marks.map(({ drawn }) => drawn),
          links.join(""),
        )}`;

  return ownerHtml(
    "Marks",
    `${all}${rows.length === 0 ? "" : `<h2>Hidden</h2>${kept}<ul>${rows.join("")}</ul>`}<p><a href="/owner">People</a> · <a href="/">Back to the drawing</a></p>`,
  );
}
