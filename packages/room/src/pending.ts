import type { Edit } from "@sanguine.build/proto/v1";

type Id = Pick<Edit, "clientId" | "number">;

/** The edits that have come and have no answer yet. */
export type Pending = {
  readonly arrives: (edit: Id) => void;
  /** The room will answer this edit, also when its page leaves. */
  readonly willAnswer: (edit: Id) => void;
  readonly answered: (edit: Id) => void;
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
  const clients = new Map<string, Map<number, "came" | "begun">>();

  const add = ({ clientId, number }: Id, state: "came" | "begun"): void => {
    const numbers = clients.get(clientId) ?? new Map<number, "came" | "begun">();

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
      add(edit, "begun");
    },
    answered,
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
