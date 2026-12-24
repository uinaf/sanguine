import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";

import { maxBytes } from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";
import { WebSocket, WebSocketServer } from "ws";

import { clientIn, editIn, kindOf, newsIn } from "./messages.ts";

export type Kind = "edit" | "answer";

export type Weather = {
  readonly delayMs: number;
  readonly isOffline: boolean;
  /** How many of the next ones get lost. */
  readonly losses: Readonly<Record<Kind, number>>;
};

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
export function openWire(serverPort: number, ear: Ear): Wire {
  const lines = new Set<() => void>();
  const door = new WebSocketServer({ noServer: true, maxPayload: maxBytes.clientMessage });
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

  /** The entry goes too, because it tells the same browser that its edit is saved. */
  function isAnswerLost(message: Uint8Array, client: string | undefined): boolean {
    if (weather.losses.answer === 0 || !newsIn(message).some((news) => news.clientId === client)) {
      return false;
    }

    if (kindOf(message) === "answer") {
      lose("answer", -1);
    }

    return true;
  }

  /** Passes messages on in order, each after the delay that holds when it comes. */
  function pass(from: WebSocket, to: WebSocket, take: (message: Uint8Array) => boolean, given: (message: Uint8Array) => void = () => {}): void {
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
    from.on("message", (data) => {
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
    let client: string | undefined;

    pass(browser, server, (message) => {
      ear.left(message);

      return !isEditLost(message);
    });
    pass(
      server,
      browser,
      (message) => {
        client ??= clientIn(message);

        return !isAnswerLost(message, client);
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
