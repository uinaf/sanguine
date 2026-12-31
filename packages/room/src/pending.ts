import type { Edit } from "@sanguine.build/proto/v1";

type Id = Pick<Edit, "clientId" | "number">;

type Waiting = "came" | Edit | { readonly copies: Set<Edit> };

type Token = { done: boolean; readonly finish: (() => void) | undefined };

type Entry = { readonly token: Token; state: Waiting };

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
  /** A retry of an answered edit cannot extend an earlier release (H11). */
  readonly waitingFor: (clientId: string) => () => boolean;
  readonly has: (clientId: string, number: number) => boolean;
};

export function newPending(began?: (client: string) => () => void): Pending {
  const clients = new Map<string, Map<number, Entry>>();

  const add = ({ clientId, number }: Id, state: Waiting): void => {
    const numbers = clients.get(clientId) ?? new Map<number, Entry>();

    const token = { done: false, finish: began?.(clientId) };

    clients.set(clientId, numbers.set(number, { token, state }));
  };

  const answered = ({ clientId, number }: Id): void => {
    const numbers = clients.get(clientId);
    const entry = numbers?.get(number);

    if (numbers === undefined || entry === undefined) {
      return;
    }

    entry.token.done = true;
    entry.token.finish?.();
    numbers.delete(number);

    if (numbers.size === 0) {
      clients.delete(clientId);
    }
  };

  const skipped = (edit: Id): void => {
    if (clients.get(edit.clientId)?.get(edit.number)?.state === "came") {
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
      const entry = clients.get(edit.clientId)?.get(edit.number);

      if (entry === undefined) {
        add(edit, edit);

        return;
      }

      const known = entry.state;

      if (known === "came") {
        entry.state = edit;
      } else if ("copies" in known) {
        known.copies.add(edit);
      } else {
        entry.state = { copies: new Set([known, edit]) };
      }
    },
    *deciding(clientId) {
      for (const { state } of clients.get(clientId)?.values() ?? []) {
        if (state === "came") {
          continue;
        }

        if ("copies" in state) {
          yield* state.copies;
        } else {
          yield state;
        }
      }
    },
    answered,
    forget: (edit) => {
      const known = clients.get(edit.clientId)?.get(edit.number)?.state;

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
    waitingFor: (clientId) => {
      const earlier = [...(clients.get(clientId)?.values() ?? [])].map(({ token }) => token);

      return () => earlier.some(({ done }) => !done);
    },
    has: (clientId, number) => clients.get(clientId)?.has(number) === true,
  };
}
