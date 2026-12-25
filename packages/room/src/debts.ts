import type { Author } from "@sanguine.build/proto/v1";

import { backlog, rate } from "./budget.ts";
import type { Clock } from "./clock.ts";
import type { Shares } from "./shares.ts";

/** What an edit costs its author. It ends once, with the bytes that every reader got: 0 if refused. */
export type Cost = (bytes: number) => void;

export type Held = {
  readonly number: number;
  readonly bytes: number;
  /** The room takes the edit now. Its place in the backlog is free again just before. */
  readonly goOn: () => void;
};

export type Debtor = {
  /** `full`: the edit is not kept, so nothing after it may go on either. */
  readonly hold: (edit: Held) => "goes on" | "waits" | "full";
  readonly charge: (bytes: number) => Cost;
  /** Forgets what waits. The client has no answer, so it sends that again (E5, E6). */
  readonly close: () => void;
};

export type Debts = {
  readonly open: (
    author: Author,
    client: () => string,
    /** The client has to know that its edits up to this number wait, or it hangs up. */
    tellLater: (number: number) => void,
  ) => Debtor;
};

type Line = {
  readonly edits: Array<Held & { readonly free: () => void }>;
  readonly tellLater: (number: number) => void;
};

type Account = {
  /** Below 0 it is a debt, and the edits of the author wait. */
  saved: number;
  countedAt: number;
  waitingBytes: number;
  readonly lines: Set<Line>;
  isServed: boolean;
  wake: AbortController;
  /** Ends when nothing waits any more. */
  over: AbortController;
};

/**
 * One count for the hands of a person and one for all their agents. So nobody gets more with a
 * second tab or another run, and an agent never makes its own person wait.
 */
const payerOf = ({ id, agent }: Author): string =>
  agent === undefined ? `person ${id}` : `agents of ${agent.personId}`;

/** Lets an author save only so many bytes in a second, because every entry goes to every reader. */
export function newDebts(clock: Clock, shares: Shares, fail: (cause: unknown) => void): Debts {
  const accounts = new Map<string, Account>();
  let sweptAt = clock.now();

  function count(account: Account): number {
    const now = clock.now();
    const passed = Math.max(0, now - account.countedAt);

    account.saved = Math.min(rate.saved, account.saved + (passed * rate.bytes) / 1000);
    account.countedAt = now;

    return account.saved;
  }

  function sweep(): void {
    const passed = Math.abs(clock.now() - sweptAt);

    if (passed < (rate.saved / rate.bytes) * 1000) {
      return;
    }

    sweptAt = clock.now();

    for (const [payer, account] of accounts) {
      if (account.lines.size === 0 && count(account) === rate.saved) {
        accounts.delete(payer);
      }
    }
  }

  function accountOf(payer: string): Account {
    const known = accounts.get(payer);

    if (known !== undefined) {
      return known;
    }

    const account = {
      ...{ saved: rate.saved, countedAt: clock.now(), waitingBytes: 0, isServed: false },
      ...{ lines: new Set<Line>(), wake: new AbortController(), over: new AbortController() },
    };

    accounts.set(payer, account);

    return account;
  }

  function goOn(account: Account): void {
    while (count(account) >= 0) {
      const [line] = account.lines;
      const next = line?.edits.shift();

      if (line === undefined || next === undefined) {
        return;
      }

      account.lines.delete(line);
      account.waitingBytes -= next.bytes;

      if (line.edits.length > 0) {
        account.lines.add(line);
      }

      next.free();
      next.goOn();
    }
  }

  async function serve(account: Account): Promise<void> {
    while (account.lines.size > 0) {
      account.wake = new AbortController();
      await clock.sleep(Math.ceil((-count(account) / rate.bytes) * 1000), account.wake.signal);
      goOn(account);
    }

    account.isServed = false;
    account.over.abort();
  }

  async function tellAll({ lines, over }: Account): Promise<void> {
    for (;;) {
      await clock.sleep(rate.tellMs, over.signal);

      if (over.signal.aborted) {
        return;
      }

      for (const { edits, tellLater } of lines) {
        tellLater(edits.at(-1)?.number ?? 0);
      }
    }
  }

  function begin(account: Account): void {
    account.isServed = true;
    account.over = new AbortController();
    Promise.all([serve(account), tellAll(account)]).catch(fail);
  }

  return {
    open: (author, client, tellLater) => {
      const payer = payerOf(author);
      const line: Line = { edits: [], tellLater };

      return {
        hold: (edit) => {
          const account = accountOf(payer);

          if (line.edits.length === 0 && count(account) >= 0) {
            return "goes on";
          }

          if (account.waitingBytes + edit.bytes > rate.waitingBytes) {
            return "full";
          }

          const free = shares.take(client(), edit.bytes + backlog.eachBytes);

          if (free === undefined) {
            return "full";
          }

          line.edits.push({ ...edit, free });
          account.waitingBytes += edit.bytes;
          account.lines.add(line);

          if (!account.isServed) {
            begin(account);
          }

          return "waits";
        },
        charge: (bytes) => {
          sweep();

          const account = accountOf(payer);
          let isOver = false;

          count(account);
          account.saved -= bytes;

          return (really) => {
            if (isOver) {
              return;
            }

            isOver = true;
            account.saved += bytes - really;

            if (account.saved >= 0) {
              account.wake.abort();
            }
          };
        },
        close: () => {
          const account = accounts.get(payer);

          for (const { bytes, free } of line.edits.splice(0)) {
            free();

            if (account !== undefined) {
              account.waitingBytes -= bytes;
            }
          }

          account?.lines.delete(line);

          if (account?.lines.size === 0) {
            account.wake.abort();
          }
        },
      };
    },
  };
}
