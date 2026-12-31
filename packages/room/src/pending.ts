import type { Edit } from "@sanguine.build/proto/v1";

type Id = Pick<Edit, "clientId" | "number">;

type Waiting = "came" | Edit | { readonly copies: Set<Edit> };

/** The edits that have come and have no answer yet. */
export type Pending = {
  readonly arrives: (edit: Id) => void;
  /** The room will answer this edit, also when its page leaves. */
  readonly willAnswer: (edit: Edit) => void;
  readonly deciding: (clientId: string) => Iterable<Edit>;
  readonly answered: (edit: Id) => void;
  /** A reconnect can send another copy while the first is being stored. Forget just this one. */
  readonly forget: (edit: Edit) => void;
  /**
   * The room had no place for it, or takes nothing of its client now. The page sends it again. When it
   * was the second copy of an edit that the room has begun to decide, that one still counts.
   */
  readonly skipped: (edit: Id) => void;
  /** Forgets the edits of this client that the room had not begun to decide. */
  readonly leaves: (clientId: string) => void;
  readonly numbersOf: (clientId: string) => ReadonlyArray<number>;
  readonly has: (clientId: string, number: number) => boolean;
};

export function newPending(): Pending {
  const clients = new Map<string, Map<number, Waiting>>();

  const add = ({ clientId, number }: Id, state: Waiting): void => {
    const numbers = clients.get(clientId) ?? new Map<number, Waiting>();

    clients.set(clientId, numbers.set(number, state));
  };

  const answered = ({ clientId, number }: Id): void => {
    const numbers = clients.get(clientId);

    if (numbers?.delete(number) === true && numbers.size === 0) {
      clients.delete(clientId);
    }
  };

  const skipped = (edit: Id): void => {
    if (clients.get(edit.clientId)?.get(edit.number) === "came") {
      answered(edit);
    }
  };

  return {
    arrives: (edit) => {
      if (clients.get(edit.clientId)?.has(edit.number) !== true) {
        add(edit, "came");
      }
    },
    willAnswer: (edit) => {
      const known = clients.get(edit.clientId)?.get(edit.number);

      if (known === undefined || known === "came") {
        add(edit, edit);
      } else if ("copies" in known) {
        known.copies.add(edit);
      } else {
        add(edit, { copies: new Set([known, edit]) });
      }
    },
    *deciding(clientId) {
      for (const each of clients.get(clientId)?.values() ?? []) {
        if (each === "came") {
          continue;
        }

        if ("copies" in each) {
          yield* each.copies;
        } else {
          yield each;
        }
      }
    },
    answered,
    forget: (edit) => {
      const known = clients.get(edit.clientId)?.get(edit.number);

      if (known === undefined || known === "came") {
        return;
      }

      if ("copies" in known) {
        known.copies.delete(edit);

        if (known.copies.size === 0) {
          answered(edit);
        }
      } else if (known === edit) {
        answered(edit);
      }
    },
    skipped,
    leaves: (clientId) => {
      for (const number of [...(clients.get(clientId)?.keys() ?? [])]) {
        skipped({ clientId, number });
      }
    },
    numbersOf: (clientId) => [...(clients.get(clientId)?.keys() ?? [])],
    has: (clientId, number) => clients.get(clientId)?.has(number) === true,
  };
}
