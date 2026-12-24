import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import { maxBytes } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";
import { WebSocket, WebSocketServer } from "ws";

import { clientIn, editIn, kindOf, newsIn } from "./messages.ts";
import type { Sight } from "./schemas.ts";

export type Weather = Sight["weather"];

type Kind = keyof Weather["losses"];

/** Hears one connection. */
export type Ear = {
  /** A message left a browser. It may still get lost. */
  readonly left: (message: Uint8Array) => void;
  /** A message reached the browser of this client. */
  readonly arrived: (message: Uint8Array, clientId: string | undefined) => void;
};

export type Wire = {
  readonly weather: () => Weather;
  readonly connections: () => number;
  readonly slow: (delayMs: number) => void;
  readonly loseNext: (kind: Kind) => void;
  readonly cut: () => void;
  readonly goOffline: () => void;
  readonly calmDown: () => void;
  readonly connect: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
};

const calm: Weather = {
  delayMs: 0,
  isOffline: false,
  losses: { edit: 0, answer: 0 },
};

/** Stands between the browser and the lab server, and passes whole messages on. */
export function openWire(serverPort: number, listen: () => Ear): Wire {
  const lines = new Set<() => void>();
  const door = new WebSocketServer({ noServer: true, maxPayload: maxBytes.clientMessage });
  const unheard = new Map<string, WebSocket>();
  let weather = calm;

  const cut = (): void => {
    for (const end of lines) {
      end();
    }
  };

  const lose = (kind: Kind, more: 1 | -1): void => {
    weather = { ...weather, losses: { ...weather.losses, [kind]: weather.losses[kind] + more } };
  };

  function isEditLost(message: Uint8Array): boolean {
    if (weather.losses.edit === 0 || editIn(message) === undefined) {
      return false;
    }

    lose("edit", -1);

    return true;
  }

  function loseAnswerTo(message: Uint8Array, browser: WebSocket): void {
    const left = editIn(message);

    if (left !== undefined && weather.losses.answer > 0) {
      lose("answer", -1);
      unheard.set(left.edit, browser);
    }
  }

  function isAnswerLost(message: Uint8Array, browser: WebSocket): boolean {
    const lost = newsIn(message).filter(({ edit }) => unheard.get(edit) === browser);

    if (kindOf(message) === "answer") {
      for (const { edit } of lost) {
        unheard.delete(edit);
      }
    }

    return lost.length > 0;
  }

  function pass(
    from: WebSocket,
    to: WebSocket,
    take: (message: Uint8Array) => boolean,
    given: (message: Uint8Array) => void = () => {},
  ): void {
    let last: Promise<void> = Promise.resolve();

    const inOrder = (act: () => void): void => {
      const due = Date.now() + weather.delayMs;
      const before = last;

      last = (async () => {
        await before;
        await sleep(Math.max(0, due - Date.now()));
        act();
      })();
    };

    from.binaryType = "arraybuffer";
    from.on("message", (data, isBinary) => {
      if (!isBinary) {
        inOrder(() => {
          to.send(String(data));
        });

        return;
      }

      const message = new Uint8Array(parse(instance(ArrayBuffer), data));

      if (take(message)) {
        inOrder(() => {
          if (to.readyState === WebSocket.OPEN) {
            to.send(message);
            given(message);
          }
        });
      }
    });
    from.on("close", () => {
      inOrder(() => {
        to.close();
      });
    });
    from.on("error", () => {});
  }

  function join(browser: WebSocket, server: WebSocket): void {
    const ear = listen();
    let client: string | undefined;

    pass(browser, server, (message) => {
      ear.left(message);

      if (isEditLost(message)) {
        return false;
      }

      loseAnswerTo(message, browser);

      return true;
    });
    pass(
      server,
      browser,
      (message) => {
        client ??= clientIn(message);

        return !isAnswerLost(message, browser);
      },
      (message) => {
        ear.arrived(message, client);
      },
    );
  }

  return {
    cut,
    weather: () => weather,
    connections: () => lines.size,
    slow: (delayMs) => {
      weather = { ...weather, delayMs };
    },
    loseNext: (kind) => {
      lose(kind, 1);
    },
    goOffline: () => {
      weather = { ...weather, isOffline: true };
      cut();
    },
    calmDown: () => {
      weather = calm;
      unheard.clear();
    },
    connect: (request, socket, head) => {
      if (weather.isOffline) {
        socket.destroy();

        return;
      }

      const server = new WebSocket(`ws://127.0.0.1:${serverPort}/canvas`, {
        origin: `http://127.0.0.1:${serverPort}`,
      });

      const end = (): void => {
        lines.delete(end);
        socket.destroy();
        server.terminate();
      };

      lines.add(end);
      socket.once("close", () => {
        lines.delete(end);
      });
      server.once("error", end);
      server.once("open", () => {
        door.handleUpgrade(request, socket, head, (browser) => {
          join(browser, server);
        });
      });
    },
  };
}
