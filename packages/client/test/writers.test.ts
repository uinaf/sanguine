import type { ServerMessageKind } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { authorOf, bytesOf, created, entry, nameOfAuthor, set } from "../../core/test/words.ts";
import { card, entries, type LiveTab, newTab, taken, work } from "./harness.ts";

const writersOf = ({ client }: Pick<LiveTab, "client">): Record<string, string> =>
  Object.fromEntries(
    [...client.picture().objects.values()].map(({ id, fields }) => [
      id,
      fields.map(({ name, writer }) => `${name} by ${nameOfAuthor(writer)}`).join(", "),
    ]),
  );

const greeting = (name: string, position: number): ServerMessageKind => ({
  case: "welcome",
  value: { you: authorOf(name), clientId: "A", historyId: "history", position },
});

test("an agent sees its own open edit with its run and the person", async () => {
  const tab = await newTab();
  const server = await tab.line(0);

  server.tell(greeting("bot 7/ann", 1));
  server.tell(entries(0, card));
  await taken(tab);
  await tab.client.add(work([set("card", "y", 1)]));
  expect(writersOf(tab)).toEqual({ card: "x by ann, y by bot 7/ann" });
});

test("each page of a large canvas has its own numbers for the writers", async () => {
  const names = Array.from({ length: 17 }, (_, at) => `p${10 + at}`);
  const text = "t".repeat(65_536);
  const long = { a: text, b: text, c: text, d: "t".repeat(60_000) };
  const tab = await newTab();
  const server = await tab.line(0);

  server.tell(greeting("ann", 1 + names.length));
  server.tell(entries(0, card));

  for (const [index, name] of names.entries()) {
    server.tell(entries(index + 1, bytesOf(entry(`S${index + 2}/s`, name, [created(name, long)]))));
  }

  await taken(tab);
  expect(writersOf(tab)).toEqual({
    card: "x by ann",
    ...Object.fromEntries(
      names.map((name) => [name, ["a", "b", "c", "d"].map((at) => `${at} by ${name}`).join(", ")]),
    ),
  });
});
