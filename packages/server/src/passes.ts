import { randomBytes } from "node:crypto";

import {
  type Permission,
  permissions,
  type Secrets,
  signAgentPass,
  signPass,
} from "@sanguine.build/access";
import type { Sender } from "@sanguine.build/proto/v1";
import type { Passes, Reached, Stranger } from "@sanguine.build/room";

export type Signer = {
  readonly passes: Passes;
  readonly passFor: (canvas: string, sender: Sender) => NonNullable<Stranger["getPass"]>;
};

/**
 * The secret lives as long as this process and is never written down. No page has a pass, so after a
 * restart there is no old one: each connection gets its own from the server that it reaches.
 */
export function openPasses(
  now: () => number,
  allowed: () => ReadonlyArray<Permission> = () => permissions,
): Signer {
  const secrets: Secrets = [randomBytes(32).toString("base64")];

  return {
    passes: { secrets, watches: true, reach: "this_computer" },
    passFor: (canvas, { id, agent }) => {
      const personId = agent?.personId ?? id;

      return async (at: Reached) => {
        const signed = await signPass({
          ...{ secrets, canvas, ...at, can: allowed(), now: now() },
          person: { id: personId, name: personId },
        });

        return agent === undefined
          ? signed
          : signAgentPass({ secrets, from: signed, agent: { id, name: id }, now: now() });
      };
    },
  };
}
