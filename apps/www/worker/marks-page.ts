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
import type { Box } from "./sketch.ts";
import { button, escaped, owner, ownerHtml } from "./owner-page.ts";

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
const numbers = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/giu;

export function inkOf({ ink }: Pick<ShownMark, "ink">): Ink | undefined {
  const { success, output } = safeParse(Ink, ink);

  return success ? output : undefined;
}

function cornersOf({ d, x, y }: Ink): ReadonlyArray<readonly [number, number]> {
  let [left, top] = [0, 0];

  return [...d.matchAll(/(?<kind>[a-df-z])(?<rest>[^a-df-z]*)/giu)].map(({ groups }) => {
    const kind = groups?.["kind"] ?? "";
    const found = (groups?.["rest"]?.match(numbers) ?? []).map(Number);
    const isNear = kind === kind.toLowerCase();

    if (kind.toUpperCase() === "H") {
      left = (isNear ? left : 0) + (found.at(-1) ?? 0);
    } else if (kind.toUpperCase() === "V") {
      top = (isNear ? top : 0) + (found.at(-1) ?? 0);
    } else if (found.length > 1) {
      left = (isNear ? left : 0) + (found.at(-2) ?? 0);
      top = (isNear ? top : 0) + (found.at(-1) ?? 0);
    }

    return [x + left, y + top] as const;
  });
}

export function boxOfInk(ink: Ink): Box {
  const corners = cornersOf(ink).filter((corner) => corner.every(Number.isFinite));

  const [left, top] = [
    Math.min(...corners.map(([x]) => x)),
    Math.min(...corners.map(([, y]) => y)),
  ];

  return {
    ...{ x: left, y: top },
    width: Math.max(...corners.map(([x]) => x)) - left,
    height: Math.max(...corners.map(([, y]) => y)) - top,
  };
}

function boxOf(inks: ReadonlyArray<Ink>): string {
  const corners = inks.flatMap(cornersOf).filter((corner) => corner.every(Number.isFinite));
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
    shown: "",
  })[state];

const copies =
  "<p>Nobody gets a hidden mark from the server any more. A copy stays in the storage and its backups, so that you can show it again. What somebody has saved or photographed stays with them.</p>";

const pictureOf = (ink: Ink | undefined, opacity?: number): string =>
  ink === undefined
    ? "<p>This mark has no picture. Nobody sees it, but every page gets what is in it.</p>"
    : picture([ink], pathOf(ink, opacity));

const linkTo = (id: string): string => `href="/owner/marks?mark=${encodeURIComponent(id)}"`;

/** `asked` is the mark that the owner has tapped. */
export function marksPage(
  drawn: ReadonlyArray<ShownMark>,
  kept: ReadonlyArray<HiddenMark>,
  asked: string | null,
): Response {
  const names = new Map(kept.map(({ id, writer }) => [id, writer]));

  const marks = drawn.map((mark) => ({
    ...mark,
    writer: mark.writer === owner ? (names.get(mark.id) ?? owner) : mark.writer,
    drawn: inkOf(mark),
  }));

  const mark = marks.find(({ id }) => id === asked);

  if (mark !== undefined) {
    return ownerHtml(
      "Hide this mark?",
      `${pictureOf(mark.drawn)}<p>By <b>${escaped(mark.writer)}</b>. It goes from every page at once.</p>${copies}${button("hide", "mark", mark.id, "Hide it from everybody")}<p><a href="/owner/marks">Cancel</a></p>`,
    );
  }

  const links = marks.map(({ id, drawn: ink, writer }) =>
    ink === undefined
      ? ""
      : `<a ${linkTo(id)} aria-label="A mark by ${escaped(writer)}">${pathOf(ink)}${hitOf(ink)}</a>`,
  );

  const list = marks.map(
    ({ id, drawn: ink, writer }) =>
      `<li><a ${linkTo(id)}>By ${escaped(writer)}${ink === undefined ? ", without a picture" : ""}</a>`,
  );

  const rows = kept.flatMap((each) =>
    each.state === "shown"
      ? []
      : [`<li>By <b>${escaped(each.writer)}</b>${pictureOf(inkOf(each), 0.6)}${nextOf(each)}`],
  );

  const inks = marks.flatMap(({ drawn: ink }) => (ink === undefined ? [] : [ink]));

  const all =
    marks.length === 0
      ? "<p>The drawing is empty.</p>"
      : `<p>Tap a mark to hide it.</p>${inks.length === 0 ? "" : picture(inks, links.join(""))}<details><summary>All marks as a list</summary><p>For one that you cannot tap in the picture.</p><ol>${list.join("")}</ol></details>`;

  return ownerHtml(
    "Marks",
    `${all}${rows.length === 0 ? "" : `<h2>Hidden</h2>${copies}<ul>${rows.join("")}</ul>`}<p><a href="/owner">People</a> · <a href="/">Back to the drawing</a></p>`,
  );
}
