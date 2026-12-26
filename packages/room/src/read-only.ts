import { type Clock, later } from "./clock.ts";
import { rate } from "./budget.ts";

/** Says to each client again and again that its edits wait (E5). Else it would hang up and dial again. */
export type Waiters<Client> = {
  readonly wait: (client: Client, editNumber: number, tell: (editNumber: number) => void) => void;
  readonly leave: (client: Client) => void;
};

export function newWaiters<Client>(clock: Clock): Waiters<Client> {
  const waiting = new Map<Client, { number: number; stop: () => void }>();

  return {
    wait: (client, editNumber, tell) => {
      const known = waiting.get(client);

      if (known !== undefined) {
        known.number = Math.max(known.number, editNumber);

        return;
      }

      const mine = { number: editNumber, stop: () => {} };

      const say = () => {
        mine.stop = later(clock, rate.tellMs, say);
        tell(mine.number);
      };

      waiting.set(client, mine);
      say();
    },
    leave: (client) => {
      waiting.get(client)?.stop();
      waiting.delete(client);
    },
  };
}
