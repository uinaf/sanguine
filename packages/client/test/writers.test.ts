import {
  type Edit,
  type EntryKind,
  RunEnd,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { bytesOf, created, entry, entryOf, nameOfAuthor, set } from "../../core/test/words.ts";
import { card, entries, type Line, type LiveTab, newTab, sees, taken, work } from "./harness.ts";

const writersOf = ({ client }: Pick<LiveTab, "client">): Record<string, string> =>
  Object.fromEntries(
    [...client.picture().objects.values()].map(({ id, fields }) => [
      id,
      fields.map(({ name, writer }) => `${name} by ${nameOfAuthor(writer)}`).join(", "),
    ]),
  );

const greeting = (name: string, position: number): ServerMessageKind => ({
  case: "welcome",
  value: { you: { id: name }, clientId: "A", historyId: "history", position },
});

test("a person sees their own open edit with their name, as the server gave it", async () => {
  const tab = await newTab();
  const server = await tab.line(0);

  server.tell(greeting("bob", 1));
  server.tell(entries(0, card));
  await taken(tab);
  await tab.client.add(work([set("card", "y", 1)]));
  expect(writersOf(tab)).toEqual({ card: "x by ann, y by bob" });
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

function sentIn({ said }: Line, number: number): Edit {
  const edits = said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []));
  const sent = edits.find((edit) => edit.number === number);

  if (sent === undefined) {
    throw new Error(`the client did not send edit ${number}`);
  }

  return sent;
}

test("an agent acts in the run that it started, and ends it", async () => {
  const tab = await newTab();
  const server = await tab.line(0);
  const start = { kind: "start", name: "Tidy up", plannedObjects: 1 } as const;
  const you = { id: "bot", agent: { personId: "ann" } };

  server.tell({
    case: "welcome",
    value: { you, clientId: "A", historyId: "history", position: 1 },
  });
  server.tell(entries(0, card));
  await taken(tab);

  const key = await tab.client.add(start);
  const { digest, request } = sentIn(server, 1);

  expect(request?.kind).toEqual({
    case: "startRun",
    value: { name: "Tidy up", plannedObjects: 1 },
  });

  const value = {
    clientId: "A",
    number: 1,
    digest,
    oldestOpenEdit: 1,
    name: "Tidy up",
    plannedObjects: 1,
  };

  const saved: EntryKind = { case: "runStarted", value };

  server.tell(entries(1, bytesOf(entryOf("A1/x", "bot 2/ann", () => saved))));
  await sees(
    () => tab.client.picture().list,
    [{ key, work: start, state: "saved", position: 2 }],
    "the start and its number",
  );

  const moved = {
    kind: "changes",
    changes: [{ ...set("card", "x", 1), seenUpTo: 2 }],
    run: 2,
    seenIn: "history",
  } as const;

  await tab.client.add(moved);
  expect(writersOf(tab)).toEqual({ card: "x by bot 2/ann" });

  const ending = { kind: "end", target: 2, reason: "finished", run: 2 } as const;

  await tab.client.add(ending);
  expect(sentIn(server, 3)).toMatchObject({
    run: 2,
    request: { kind: { case: "endRun", value: { run: 2, reason: RunEnd.finished } } },
  });
  expect(tab.client.picture().list.map((item) => item.work)).toEqual([start, moved, ending]);
});
