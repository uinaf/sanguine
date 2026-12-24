import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { array, instance, number, object, parse } from "valibot";

import { editIn, newsIn, readEntry } from "./messages.ts";
import type { Ear } from "./wire.ts";

export type Facts = {
  /** Edits that a browser was told are saved. */
  readonly confirmed: number;
  /** Edits that left a browser and got no answer yet. */
  readonly waiting: number;
  /** Those of them that are in the file already. */
  readonly waitingInFile: number;
  readonly refused: number;
  /** Entries in the database file. */
  readonly inFile: number;
  /** Edits that a browser was told are saved, and that are not at that place in the file. */
  readonly missing: ReadonlyArray<string>;
};

export type Witness = Ear & { readonly facts: () => Facts };

const Rows = array(object({ position: number(), entry: instance(Uint8Array) }));

/** The file itself, read by position. It works while no server runs. */
function readFile(file: string): ReadonlyMap<number, string> {
  if (!existsSync(file)) {
    return new Map();
  }

  const database = new DatabaseSync(file, { readOnly: true });

  try {
    const hasEntries =
      database.prepare("SELECT 1 FROM sqlite_master WHERE name = 'entry'").get() !== undefined;

    const rows = hasEntries
      ? database.prepare("SELECT position, entry FROM entry WHERE canvas = 'lab'").all()
      : [];

    return new Map(
      parse(Rows, rows).map(({ position, entry }) => [position, readEntry(entry).edit]),
    );
  } finally {
    database.close();
  }
}

/** Knows only what passed the wire and what the file holds. It never asks the product. */
export function openWitness(file: string): Witness {
  const saved = new Map<string, number>();
  const refused = new Set<string>();
  const waiting = new Set<string>();

  return {
    left: (message) => {
      const edit = editIn(message);

      if (edit !== undefined && !saved.has(edit) && !refused.has(edit)) {
        waiting.add(edit);
      }
    },
    arrived: (message, client) => {
      for (const { clientId, edit, end } of newsIn(message)) {
        if (clientId !== client) {
          continue;
        }

        waiting.delete(edit);

        if (end === "refused") {
          refused.add(edit);
        } else if (end !== "forgotten") {
          saved.set(edit, end.position);
        }
      }
    },
    facts: () => {
      const entries = readFile(file);
      const inFile = new Set(entries.values());

      return {
        ...{ confirmed: saved.size, waiting: waiting.size, refused: refused.size },
        waitingInFile: [...waiting].filter((edit) => inFile.has(edit)).length,
        inFile: entries.size,
        missing: [...saved]
          .filter(([edit, position]) => entries.get(position) !== edit)
          .map(([edit]) => edit),
      };
    },
  };
}
