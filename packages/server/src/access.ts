import type { IncomingMessage } from "node:http";

import type { Secrets } from "@sanguine.build/access";
import {
  checkSecrets,
  type Place,
  readQuestion,
  strangeName,
  tellSeldom,
} from "@sanguine.build/access/inside";
import type { Passes, Problem, Rooms } from "@sanguine.build/room";

type Asked = Pick<IncomingMessage, "headers" | "url">;

export interface Access {
  /**
   * Whether the browser asked for this computer by its own name. A site can let its name point to
   * 127.0.0.1, and then its pages could read everything here. A request that names a whole address
   * instead of a path is meant for a proxy, and its `Host` says nothing.
   */
  readonly isForUs: (request: Asked) => boolean;
  /** Whether a page of this server asks. A request without `Origin` does not come from one. */
  readonly isFromOurPage: (request: Asked) => boolean;
}

/** There is no login, so only a browser on this computer may come in, and only from our own page. */
export function openLocalAccess(port: number): Access {
  const ours = ["localhost", "127.0.0.1", "[::1]"].map((name) => new URL(`http://${name}:${port}`));
  const [hosts, origins] = [ours.map(({ host }) => host), ours.map(({ origin }) => origin)];

  const isForUs = ({ url, headers: { host } }: Asked): boolean =>
    url?.startsWith("/") === true && host !== undefined && hosts.includes(host.toLowerCase());

  return {
    isForUs,
    isFromOurPage: (request) =>
      isForUs(request) &&
      request.headers.origin !== undefined &&
      origins.includes(request.headers.origin),
  };
}

export type Answer =
  | { readonly status: 200; readonly place: Place }
  | { readonly status: 401 }
  | { readonly status: 503 };

export interface TeamAccess {
  readonly passes: Passes;
  /**
   * Answers the backend of the team, which needs the position for a new pass. The canvas opens only after
   * the proof is good. Whoever asks without one hears no reason.
   */
  readonly position: (
    rooms: Pick<Rooms, "reached">,
    canvas: string,
    authorization: string | undefined,
  ) => Promise<Answer>;
}

/** For a server that a network reaches: whoever brings a pass of the team comes in, and nobody else. */
export function openAccess({
  secrets,
  now,
  report,
}: {
  readonly secrets: Secrets;
  readonly now: () => number;
  readonly report: (problem: Problem) => void;
}): TeamAccess {
  checkSecrets(secrets);

  let askedFor = "";

  const tellWhy = tellSeldom<string>({ now }, (why) => {
    report({
      canvas: askedFor,
      error: new Error(`a question for the position was turned away: ${why}`),
    });
  });

  return {
    passes: { secrets, watches: true, reach: "network" },
    position: async (rooms, canvas, authorization = "") => {
      const signed = /^Bearer (\S+)$/iu.exec(authorization)?.[1] ?? "";
      const read = await readQuestion(signed, { secrets, canvas, now: now() });

      if (read.tag === "refused") {
        askedFor = strangeName(canvas);
        tellWhy(read.why);

        return { status: 401 };
      }

      try {
        return { status: 200, place: await rooms.reached(canvas) };
      } catch (cause) {
        report({
          canvas,
          error: new Error("nobody can get a pass, because the canvas does not open", { cause }),
        });

        return { status: 503 };
      }
    },
  };
}
