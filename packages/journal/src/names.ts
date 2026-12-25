import { mostOwners, nameBytes } from "./budget.ts";
import type { ClaimingJournal, ClientIds, ClientOwner } from "./journal.ts";

const encoder = new TextEncoder();

/** Whether a journal takes this name. The empty one is the log of the canvas itself. */
export const isName = (name: string): boolean =>
  name.length <= nameBytes &&
  name.isWellFormed() &&
  !name.includes("\0") &&
  encoder.encode(name).length <= nameBytes;

function requireName(name: string): string {
  if (!isName(name)) {
    throw new Error(
      `the journal takes a name of at most ${nameBytes} bytes, without half of a surrogate pair and without U+0000, and not ${JSON.stringify(name.slice(0, 40))}`,
    );
  }

  return name;
}

function requirePlace(place: { canvas: string; history: string; log?: string }): void {
  requireName(place.canvas);
  requireName(place.history);
  requireName(place.log ?? "");
}

/**
 * Refuses a name that a database would change or not take. A store writes the same character in place
 * of each half of a surrogate pair, so two canvases would become one.
 */
export function withNames(
  newHistory: () => string,
  open: (newHistory: () => string) => ClaimingJournal,
): ClaimingJournal {
  const journal = open(() => requireName(newHistory()));

  return {
    claim: async (canvas) => journal.claim(requireName(canvas)),
    commit: async (batch) => {
      requirePlace(batch);
      requireName(batch.batchId);

      return journal.commit(batch);
    },
    read: async (from, after) => {
      requirePlace(from);

      return journal.read(from, after);
    },
    find: async (from, ids) => {
      requirePlace(from);

      return journal.find(from, ids);
    },
    renew: async (owner) => {
      requirePlace(owner);

      return journal.renew(owner);
    },
    claimFor: async (canvas, address, attempt, why) => {
      requireName(canvas);
      requireName(address);

      if (requireName(attempt) === "") {
        throw new Error("a claim needs the id of its attempt");
      }

      if (why?.tag === "again") {
        requirePlace(why.owner);

        if (why.owner.canvas !== canvas) {
          throw new Error("a claim names its owner of another canvas");
        }
      }

      return journal.claimFor(canvas, address, attempt, why);
    },
    extend: async (owners) => {
      owners.forEach(requirePlace);

      if (owners.length > mostOwners) {
        throw new Error(`one question extends at most ${mostOwners} claims, not ${owners.length}`);
      }

      return owners.length === 0 ? [] : journal.extend(owners);
    },
    giveBack: async (owner) => {
      requirePlace(owner);

      return journal.giveBack(owner);
    },
  };
}

type Ids = {
  remember: (canvas: string, client: string, author: string, person: string) => Promise<void>;
  knows: (canvas: string, client: string, author: string, person: string) => Promise<boolean>;
};

function partsOf({ id, agent }: ClientOwner): readonly [author: string, person: string] {
  if (id === "" || agent?.personId === "") {
    throw new Error("a client id belongs to somebody with a name, and this one is empty");
  }

  return [requireName(id), requireName(agent?.personId ?? "")];
}

/** A client may say any id, so one that no database can keep is only unknown. */
export function withClientNames({ remember, knows }: Ids): ClientIds {
  return {
    remember: async (canvas, client, owner) =>
      remember(requireName(canvas), requireName(client), ...partsOf(owner)),
    knows: async (canvas, client, owner) =>
      isName(client) && knows(requireName(canvas), client, ...partsOf(owner)),
  };
}
