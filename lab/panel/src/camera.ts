import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Picture } from "@sanguine.build/client";
import type { Value } from "@sanguine.build/proto/v1";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { fromToken, inWords, type Story } from "../../sim/src/story.ts";
import type { Trouble } from "../../sim/src/verdict.ts";
import { runStory } from "../../sim/src/world.ts";
import type { Film, Frame } from "./schemas.ts";

const wordsOf = ({ kind }: Value): string =>
  kind.case === "text" || kind.case === "whole" ? String(kind.value) : (kind.case ?? "nothing");

const cardsOf = ({ objects }: Picture): Frame["people"][number]["cards"] =>
  objects.map(({ id, fields }) => ({
    id,
    fields: fields.map(({ name, value }) => `${name}: ${wordsOf(value)}`),
  }));

function verdictOf(trouble: Trouble | undefined): Film["verdict"] {
  if (trouble === undefined) {
    return { title: "Every promise was kept" };
  }

  return trouble.tag === "broken"
    ? {
        title: `Broken promise: ${trouble.promise}`,
        ...{ promise: trouble.promise, expected: trouble.expected },
        seen: `${trouble.what}. ${trouble.seen}`,
      }
    : { title: `No verdict: ${trouble.tag}`, seen: trouble.seen };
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

  const { trouble, digest } = await runStory(story, {
    module,
    onLook: ({ at, tabs, stored }) => {
      const people = [...tabs.values()].map((tab) => {
        const picture = tab.client()?.picture();

        return picture === undefined
          ? { name: tab.name, connection: "closed" as const, cards: [], edits: [] }
          : {
              ...{ name: tab.name, connection: picture.connection, cards: cardsOf(picture) },
              edits: [
                ...picture.open.map(({ number, state }) => `edit number ${number}: ${state}`),
                ...picture.unresolved.map(
                  ({ edit, state }) => `edit number ${edit.number}: ${state}. The person decides`,
                ),
              ],
            };
      });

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

  return { token, frames, digest, verdict: verdictOf(trouble) };
}

await runMain(async () => {
  const [token] = process.argv.slice(2);

  if (token === undefined) {
    throw new CouldNotRun("give the token of a story");
  }

  process.stdout.write(JSON.stringify(await film(token)));

  return exit.ok;
});
