import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { array, instance, number, object, parse } from "valibot";

import { type Content, editIn, newsIn, readEntry } from "./messages.ts";
import type { Sight } from "./schemas.ts";
import type { Ear } from "./wire.ts";

export type Witness = { readonly listen: () => Ear; readonly facts: () => Sight["facts"] };

type Told = { readonly position: number; readonly knows: Content | Uint8Array | undefined };

type Stored = ReturnType<typeof readEntry> & { readonly entry: Uint8Array };

const Rows = array(object({ position: number(), entry: instance(Uint8Array) }));

function readFile(file: string): ReadonlyMap<number, Stored> {
  if (!existsSync(file)) {
    return new Map();
  }

  const database = new DatabaseSync(file, { readOnly: true, timeout: 5000 });

  try {
    const hasEntries =
      database.prepare("SELECT 1 FROM sqlite_master WHERE name = 'entry'").get() !== undefined;

    const rows = hasEntries
      ? database.prepare("SELECT position, entry FROM entry WHERE canvas = 'lab'").all()
      : [];

    return new Map(
      parse(Rows, rows).map(({ position, entry }) => [position, { ...readEntry(entry), entry }]),
    );
  } finally {
    database.close();
  }
}

function wrongWith(edit: string, told: Told, stored: Stored | undefined) {
  if (stored?.edit !== edit) {
    return "missing";
  }

  const { knows } = told;
  const same = ArrayBuffer.isView(knows) ? stored.entry : stored.content;

  return knows === undefined || isDeepStrictEqual(knows, same) ? undefined : "changed";
}

/** Knows only what passed the wire and what the file holds. It never asks the product. */
export function openWitness(file: string): Witness {
  const saved = new Map<string, ReadonlyArray<Told>>();
  const refused = new Set<string>();
  const waiting = new Map<string, Content>();

  return {
    listen: () => {
      const sent = new Map<string, Content>();

      return {
        left: (message) => {
          const left = editIn(message);

          if (left === undefined) {
            return;
          }

          sent.set(left.edit, left.content);
          waiting.set(left.edit, left.content);
        },
        arrived: (message, client) => {
          const news = newsIn(message).filter(({ clientId }) => clientId === client);

          for (const { edit, end, entry } of news) {
            const about = entry ? readEntry(entry).content : sent.get(edit);

            if (isDeepStrictEqual(about, waiting.get(edit))) {
              waiting.delete(edit);
            }

            if (end === "refused") {
              refused.add(edit);
            } else if (end !== "forgotten") {
              const told = { position: end.position, knows: entry ?? sent.get(edit) };
              const before = saved.get(edit) ?? [];

              if (!before.some((one) => isDeepStrictEqual(one, told))) {
                saved.set(edit, [...before, told]);
              }
            }
          }
        },
      };
    },
    facts: () => {
      const stored = readFile(file);

      const isStored = ([edit, content]: readonly [string, Content]): boolean =>
        [...stored.values()].some(
          (one) => one.edit === edit && isDeepStrictEqual(one.content, content),
        );

      const named = (wrong: "missing" | "changed"): Array<string> =>
        [...saved].flatMap(([edit, all]) =>
          all.some((told) => wrongWith(edit, told, stored.get(told.position)) === wrong)
            ? [edit]
            : [],
        );

      return {
        ...{ confirmed: saved.size, waiting: waiting.size, refused: refused.size },
        waitingInFile: [...waiting].filter(isStored).length,
        inFile: stored.size,
        missing: named("missing"),
        changed: named("changed"),
        unseen: [...saved.values()].filter((all) => all.every(({ knows }) => knows === undefined))
          .length,
      };
    },
  };
}
