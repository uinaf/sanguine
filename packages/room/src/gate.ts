import type { Secrets } from "@sanguine.build/access";
import {
  type HeldPass,
  holdPass,
  type OpenCanvas,
  type WhyEnded,
} from "@sanguine.build/access/inside";
import { ReconnectReason, type Rights, type Sender } from "@sanguine.build/proto/v1";

import type { Clock } from "./clock.ts";
import { encode } from "./sending.ts";

export type Passes = {
  readonly secrets: Secrets;
  /**
   * With `true`, a timer closes a quiet connection at the end of its pass. A host that sleeps with open
   * sockets says `false`: every message looks at the pass first, so nothing goes out after its end.
   */
  readonly watches: boolean;
  /**
   * Who can reach this server. Without agents, every page brings its own pass, no pass of an agent is
   * good, and nobody starts a run. The rule that stops an agent from starting again is not built (S13).
   */
  readonly reach: "this_computer" | "network" | "network_without_agents";
};

export const refusesAgents = ({ reach }: Passes): boolean => reach === "network_without_agents";

/** How far a canvas is. A pass is signed for it. */
export type Reached = { readonly history: string; readonly position: number };

type OpenedCanvas = OpenCanvas & {
  readonly endedAt: (personId: string) => number;
};

/** What the room asks and tells the pass of one connection. */
export type PeerPass = Pick<HeldPass, "isGood" | "may" | "leave"> & {
  readonly enter: (
    canvas: OpenedCanvas,
    room: { readonly wanted: () => void; readonly ended: () => void },
  ) => boolean;
  /** `false` when the pass was not taken. Then the connection has ended. */
  readonly renew: (signed: string) => Promise<boolean>;
  readonly current: () =>
    | { readonly rights: Rights; readonly position: number; readonly endsAt: number }
    | undefined;
  /** Only when the host signs for its people itself. Then the page is never asked. */
  readonly sign?: ((at: Reached) => Promise<string>) | undefined;
  /** Asked for every edit that starts a run. */
  readonly startsRuns: boolean;
};

export type Gate = {
  /** Checks what needs no open canvas (S14). */
  readonly read: (signed: string) => Promise<Sender | undefined>;
  readonly pass: PeerPass;
  /** Call it when `isOut` changes. */
  readonly look: () => void;
};

type Outside = {
  readonly canvas: string;
  readonly passes: Passes;
  readonly isOut: (personId: string) => boolean;
  readonly sign?: PeerPass["sign"];
  readonly clock: Clock;
  readonly send: (message: Uint8Array) => void;
  readonly turnAway: () => void;
  readonly tell: (why: WhyEnded) => void;
  readonly report: (error: Error) => void;
};

const nobodyEnded: OpenedCanvas["endedAt"] = () => 0;

export function openGate(outside: Outside): Gate {
  const { canvas, passes, isOut, sign, clock, send, turnAway, tell, report } = outside;
  let isWanted = false;
  let endedAt = nobodyEnded;

  let room = {
    wanted: () => {
      isWanted = true;
    },
    ended: turnAway,
  };

  const held = holdPass({
    at: { secrets: passes.secrets, canvas },
    ...{ clock, watches: passes.watches, refusesAgents: refusesAgents(passes), report },
    endedAt: ({ person }) => (isOut(person.id) ? Infinity : endedAt(person.id)),
    ask: () => {
      room.wanted();
    },
    end: (why) => {
      try {
        send(encode({ case: "reconnect", value: { reason: ReconnectReason.passNeeded } }));
      } finally {
        room.ended();
        tell(why);
      }
    },
  });

  return {
    look: held.look,
    read: async (signed) => {
      const pass = await held.take(signed);

      if (pass === undefined) {
        return undefined;
      }

      const { person, agent } = pass;

      return agent === undefined
        ? { id: person.id }
        : { id: agent.id, agent: { personId: person.id } };
    },
    pass: {
      ...{ isGood: held.isGood, may: held.may, leave: held.leave, sign },
      startsRuns: !refusesAgents(passes),
      enter: (open, next) => {
        room = next;
        ({ endedAt } = open);

        const isGood = held.enter(open);

        if (isGood && isWanted) {
          next.wanted();
        }

        return isGood;
      },
      renew: async (signed) => (await held.take(signed)) !== undefined,
      current: () => {
        const current = held.current();

        if (!current) {
          return undefined;
        }

        const { can, position, endsAt } = current;

        return {
          position,
          endsAt,
          rights: {
            canView: can.has("view"),
            canComment: can.has("comment"),
            canSuggest: can.has("suggest"),
            canEdit: can.has("edit"),
            canApprove: can.has("approve"),
            canExport: can.has("export"),
            canAdmin: can.has("admin"),
          },
        };
      },
    },
  };
}
