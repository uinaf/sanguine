import type { Proposal } from "@sanguine.build/core";
import type { Host } from "@sanguine.build/room";
import type { Stage } from "./stage.ts";

type Grant = {
  readonly connection: object;
  readonly client: string;
  readonly grab: number;
  readonly cards: ReadonlyArray<string>;
  readonly until: number;
  waiting?: ReadonlyArray<object>;
};

const needsHolds = (group: ReadonlyArray<Proposal>) =>
  group.some(
    ({ edit, sender }) =>
      edit.request?.kind.case === "undoRun" ||
      (sender.agent !== undefined && edit.changes.length > 0),
  );

type Observer = ReturnType<NonNullable<Host["observeHolds"]>>;

/** One ledger per room, from grants as issued, before the reader can delay a message. */
export function watchGrants(
  { now, fail }: Pick<Stage, "now" | "fail">,
  record?: (group: ReadonlyArray<Proposal>, ids: ReadonlyArray<string>) => void,
): Observer & {
  readonly check: (ids: ReadonlyArray<string>) => void;
} {
  const pending = new Map<object, string>();
  let grants: Array<Grant> = [];
  let open = false;
  let expected: Array<string> | undefined;

  function tidy(at: number) {
    grants = grants.filter(({ until, waiting }) =>
      waiting === undefined ? until > at : waiting.some((item) => pending.has(item)),
    );
  }

  return {
    began: (client) => {
      const item = {};
      pending.set(item, client);

      return () => pending.delete(item);
    },
    granted: (connection, client, { grab, objectIds }, until) => {
      const at = now();
      tidy(at);

      const old = grants.find(
        (item) => item.connection === connection && item.grab === grab && !item.waiting,
      );

      if (!old && open) {
        fail("granted what nobody asked for", `new grab ${grab} during an open group (H2)`);
      }

      grants = grants.filter((item) => item !== old);
      grants.push({
        connection,
        client,
        grab,
        cards: [...new Set(objectIds)],
        until,
      });
      let total = 0;
      let own = 0;

      for (const grant of grants) {
        total += grant.cards.length;

        if (grant.connection === connection) {
          own += grant.cards.length;
        }
      }

      if (own > 100 || total > 10_000) {
        fail(
          "granted what nobody asked for",
          `granted ${own} objects on one connection, ${total} in all (H1)`,
        );
      }
    },
    released: (connection, grab) => {
      tidy(now());

      for (const item of grants) {
        if (
          item.connection === connection &&
          (grab === undefined || item.grab === grab) &&
          !item.waiting
        ) {
          item.waiting = [...pending].flatMap(([key, client]) =>
            client === item.client ? [key] : [],
          );
        }
      }
    },
    opening: (group) => {
      open = needsHolds(group);
      tidy(now());
      const ids = open ? grants.flatMap(({ cards }) => cards) : [];
      expected = [...new Set(ids)].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
      record?.(group, expected);
    },
    check: (ids) => {
      if (!expected || expected.length !== ids.length || expected.some((id, i) => ids[i] !== id)) {
        fail(
          "wrong holds at group opening",
          `expected ${expected?.join(", ") ?? "a group"}, core received ${ids.join(", ")} (H1)`,
        );
      }

      expected = undefined;
    },
    tookOnly: (group) => {
      open = needsHolds(group);
    },
    closed: () => {
      open = false;
      expected = undefined;
    },
  };
}
