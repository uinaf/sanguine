import { mostOwners, nameBytes, packedPartBytes } from "./budget.ts";
import type { ClaimingJournal, ClientIds, ClientOwner, Snapshots } from "./journal.ts";

const encoder = new TextEncoder();

/** Whether a journal takes this name. The empty one is the log of the canvas itself. */
export const isName = (name: string): boolean =>
  name.length <= nameBytes &&
  name.isWellFormed() &&
  !name.includes("\0") &&
  encoder.encode(name).length <= nameBytes;

export function requireName(name: string): string {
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
  return checkNames(open(() => requireName(newHistory())));
}

export function checkNames(journal: ClaimingJournal): ClaimingJournal {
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

function requireNumber(number: number): void {
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`the journal takes a whole number from 0 on, and not ${number}`);
  }
}

export function checkSnapshotNames(snapshots: Snapshots): Snapshots {
  return {
    beginSnapshot: async (owner, name, position) => {
      requirePlace(owner);
      requireNumber(position);

      return snapshots.beginSnapshot(owner, requireName(name), position);
    },
    writePart: async (part) => {
      requireName(part.canvas);
      requireName(part.name);
      requireNumber(part.number);

      if (part.bytes.length > packedPartBytes) {
        throw new Error(
          `a packed part of a snapshot has at most ${packedPartBytes} bytes, and not ${part.bytes.length}`,
        );
      }

      return snapshots.writePart(part);
    },
    publishSnapshot: async (owner, name, parts) => {
      requirePlace(owner);
      requireNumber(parts);

      return snapshots.publishSnapshot(owner, requireName(name), parts);
    },
    storeVerdict: async (owner, name, isGood) => {
      requirePlace(owner);

      return snapshots.storeVerdict(owner, requireName(name), isGood);
    },
    removeSnapshot: async (owner, name, why) => {
      requirePlace(owner);

      return snapshots.removeSnapshot(owner, requireName(name), why);
    },
    allowSnapshots: async (place, wrong) => {
      requirePlace(place);

      return snapshots.allowSnapshots(place, wrong.map(requireName));
    },
    deleteLeftover: async (canvas) => snapshots.deleteLeftover(requireName(canvas)),
    listSnapshots: async (from) => {
      requirePlace(from);

      return snapshots.listSnapshots(from);
    },
    readPart: async (from, name, number) => {
      requirePlace(from);
      requireNumber(number);

      return snapshots.readPart(from, requireName(name), number);
    },
  };
}
