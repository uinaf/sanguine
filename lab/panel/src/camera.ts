import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Item } from "@sanguine.build/client";
import type { PagePicture } from "@sanguine.build/client/page";
import { type CanvasObject, RefusalReason, type Value } from "@sanguine.build/proto/v1";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { fromToken, inWords, type Story } from "../../sim/src/story.ts";
import { kindOf, type Trouble } from "../../sim/src/verdict.ts";
import { runStory } from "../../sim/src/world.ts";
import type { Film, Frame } from "./schemas.ts";

type Person = Frame["people"][number];

const valueInWords = ({ kind }: Value): string =>
  kind.case === "text" || kind.case === "whole" ? String(kind.value) : (kind.case ?? "nothing");

const cardsOf = (objects: ReadonlyArray<CanvasObject>): Person["cards"] =>
  objects.map(({ id, fields }) => ({
    id,
    fields: fields.map(({ name, value }) => `${name}: ${valueInWords(value)}`),
  }));

const reasonInWords = (wanted: Extract<Item, { state: "refused" }>["reason"]): string =>
  Object.entries(RefusalReason).find(([, reason]) => reason === wanted)?.[0] ?? String(wanted);

function stateInWords(item: Item): string {
  switch (item.state) {
    case "waiting":
      return {
        keeping: "the device does not have it yet",
        kept: "on the device, not sent",
        sent: "sent, no answer yet",
      }[item.step];
    case "saved":
      return item.position === undefined
        ? "saved, its entry is on the way"
        : `saved as entry ${item.position}`;
    case "refused":
      return `refused: ${reasonInWords(item.reason)}. The person decides`;
    case "unknown":
      return "nobody knows if it is saved. The person decides";
    case "left":
      return "a closed tab never sent it. The person decides";
  }
}

const personOf = (name: string, picture: PagePicture | undefined): Person =>
  picture === undefined
    ? { name, connection: "closed", cards: [], edits: [] }
    : {
        name,
        connection: picture.isStuck ? "stuck" : picture.connection,
        cards: cardsOf(picture.objects),
        edits: [
          ...picture.list.map((item) => `edit ${item.key}: ${stateInWords(item)}`),
          ...(picture.hasMore ? ["a closed tab left something that is not shown yet"] : []),
        ],
      };

function verdictOf(troubles: ReadonlyArray<Trouble>): Film["verdict"] {
  const names = [
    ...new Set(
      troubles.map((trouble) =>
        trouble.tag === "broken"
          ? `Broken promise: ${trouble.promise}`
          : `No verdict: ${trouble.tag}`,
      ),
    ),
  ];

  return {
    title: names.length === 0 ? "Every promise was kept" : names.join(". "),
    reasons: troubles.map((trouble) =>
      trouble.tag === "broken"
        ? { expected: trouble.expected, seen: `${kindOf(trouble)}: ${trouble.seen}` }
        : { seen: trouble.seen },
    ),
  };
}

async function film(token: string): Promise<Film> {
  const story: Story = fromToken(token);
  const frames: Array<Frame> = [];

  const events = [
    ...story.steps.map((step) => ({ at: step.at, says: inWords(step) })),
    { at: story.lasts, says: "The bad day is over" },
  ];

  let last = "";

  const module = await WebAssembly.compile(
    await readFile(join(import.meta.dirname, "../../../blood/dist/core.wasm")),
  );

  const { troubles, digest } = await runStory(story, {
    module,
    onLook: ({ at, tabs, stored }) => {
      const people = [...tabs.values()].map(({ name, page }) => personOf(name, page()?.picture()));
      const happened: Array<string> = [];

      while (events[0] !== undefined && events[0].at <= at) {
        happened.push(events[0].says);
        events.shift();
      }

      const seen = JSON.stringify([people, stored]);

      if (seen !== last || happened.length > 0) {
        last = seen;
        frames.push({ at, happened, people, stored });
      }
    },
  });

  return { token, frames, digest, verdict: verdictOf(troubles) };
}

await runMain(async () => {
  const [token] = process.argv.slice(2);

  if (token === undefined) {
    throw new CouldNotRun("give the token of a story");
  }

  process.stdout.write(JSON.stringify(await film(token)));

  return exit.ok;
});
