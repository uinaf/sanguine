import { createServer, type Server, type ServerResponse } from "node:http";

import type { Answer, TeamAccess } from "./access.ts";
import type { Host } from "./host.ts";
import { turnAway } from "./listen.ts";

/** What the backend of a team can ask about a canvas. Each one checks its proof before anything opens. */
export const questions = ["position"] as const satisfies ReadonlyArray<keyof TeamAccess>;

type Address = { readonly canvas: string; readonly ask: string | undefined };

function readAddress(url = ""): Address | undefined {
  const [, name, ask] = /^\/sanguine\/canvas\/([^/?#]+)(?:\/([^/?#]+))?$/u.exec(url) ?? [];

  if (name === undefined) {
    return undefined;
  }

  try {
    return { canvas: decodeURIComponent(name), ask };
  } catch {
    return undefined;
  }
}

function say(response: ServerResponse, answer: Answer | { readonly status: 404 }): void {
  try {
    const isPlace = answer.status === 200;

    response.writeHead(answer.status, {
      "cache-control": "no-store",
      ...(isPlace ? { "content-type": "application/json; charset=utf-8" } : null),
      ...(answer.status === 401 ? { "www-authenticate": "Bearer" } : null),
    });
    response.end(isPlace ? JSON.stringify(answer.place) : "");
  } catch {
    response.destroy();
  }
}

async function reply(response: ServerResponse, ask: () => Promise<Answer>): Promise<void> {
  const answer = await ask().catch((): Answer => ({ status: 503 }));

  say(response, answer);
}

/**
 * Every address of a server that a network reaches. A page brings its pass in its first message, never in
 * the address, because addresses end up in logs. `Origin` proves nothing here: a browser sends no pass
 * by itself.
 */
export function openDoor(
  { rooms, letIn }: Pick<Host, "rooms" | "letIn">,
  access: TeamAccess,
): Server {
  const server = createServer((request, response) => {
    const address = readAddress(request.url);
    const question = questions.find((each) => each === address?.ask);

    if (request.method !== "POST" || address === undefined || question === undefined) {
      say(response, { status: 404 });

      return;
    }

    void reply(response, () =>
      access[question](rooms, address.canvas, request.headers.authorization),
    );
  });

  server.on("upgrade", (request, socket, head) => {
    const address = readAddress(request.url);

    socket.on("error", () => {
      socket.destroy();
    });

    if (address === undefined || address.ask !== undefined) {
      turnAway(socket, "404 Not Found");
    } else {
      letIn(address.canvas, request, socket, head, undefined);
    }
  });

  return server;
}
