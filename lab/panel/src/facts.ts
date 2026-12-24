import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";

import { array, instance, number, object, parse } from "valibot";

import { type Content, editIn, newsIn, readEntry } from "./messages.ts";
import type { Sight } from "./schemas.ts";
import type { Ear } from "./wire.ts";

export type Witness = Ear & { readonly facts: () => Sight["facts"] };

type Told = { readonly position: number; readonly entry: Uint8Array | undefined };

const Rows = array(object({ position: number(), entry: instance(Uint8Array) }));

function readFile(file: string): ReadonlyMap<number, Uint8Array> {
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

    return new Map(parse(Rows, rows).map(({ position, entry }) => [position, entry]));
  } finally {
    database.close();
  }
}

/** Knows only what passed the wire and what the file holds. It never asks the product. */
export function openWitness(file: string): Witness {
  const sent = new Map<string, Array<Content>>();
  const saved = new Map<string, Told>();
  const refused = new Set<string>();
  const waiting = new Set<string>();

  function wrongIn(edit: string, told: Told, stored: Uint8Array | undefined) {
    const found = stored && readEntry(stored);

    if (found?.edit !== edit) {
      return "missing";
    }

    const versions = sent.get(edit);
    const isSent = versions?.some((content) => isDeepStrictEqual(content, found.content)) ?? true;
    const isHeard = told.entry === undefined || isDeepStrictEqual(told.entry, stored);

    return isSent && isHeard ? undefined : "changed";
  }

  return {
    left: (message) => {
      const left = editIn(message);

      if (left === undefined) {
        return;
      }

      const { edit, content } = left;
      const versions = sent.get(edit) ?? [];

      if (!versions.some((version) => isDeepStrictEqual(version, content))) {
        sent.set(edit, [...versions, content]);
      }

      if (!saved.has(edit) && !refused.has(edit)) {
        waiting.add(edit);
      }
    },
    arrived: (message, client) => {
      for (const { clientId, edit, end, entry } of newsIn(message)) {
        if (clientId !== client) {
          continue;
        }

        waiting.delete(edit);

        if (end === "refused") {
          refused.add(edit);
        } else if (end !== "forgotten") {
          const first = saved.get(edit);

          saved.set(edit, {
            position: first?.position ?? end.position,
            entry: first?.entry ?? entry,
          });
        }
      }
    },
    facts: () => {
      const entries = readFile(file);
      const inFile = new Set([...entries.values()].map((entry) => readEntry(entry).edit));

      const wrong = [...saved].map(([edit, told]) => ({
        edit,
        is: wrongIn(edit, told, entries.get(told.position)),
      }));

      const named = (is: "missing" | "changed"): Array<string> =>
        wrong.flatMap((each) => (each.is === is ? [each.edit] : []));

      return {
        ...{ confirmed: saved.size, waiting: waiting.size, refused: refused.size },
        waitingInFile: [...waiting].filter((edit) => inFile.has(edit)).length,
        inFile: entries.size,
        missing: named("missing"),
        changed: named("changed"),
        unseen: [...saved].filter(([edit, { entry }]) => entry === undefined && !sent.has(edit))
          .length,
      };
    },
  };
}
