/// <reference path="./wasm.d.ts" />
import { type Core, openCore } from "@sanguine.build/core";
import { version } from "@sanguine.build/core/inside";
import module from "@sanguine.build/core/core.wasm";
import { smallHost } from "@sanguine.build/room";
import { instance, is } from "valibot";

import { openSocket } from "./platform.ts";
import { textOf, versionIn } from "./far.ts";

/**
 * The Durable Object in which a snapshot is checked. It is only a core: what arrives goes in, and its
 * answer goes back. It stores nothing and cannot reach a canvas.
 */
export class Checker {
  async fetch(request: Request): Promise<Response> {
    if (versionIn(request.url) !== version) {
      return new Response(`This checker has the version ${version}.\n`, { status: 409 });
    }

    const { answer, socket } = openSocket();
    let core: Promise<Core> | undefined = openCore(module, smallHost.coreBytes);

    const answerTo = async (input: Uint8Array): Promise<void> => {
      try {
        const output = (await core)?.step(input);

        if (output !== undefined && socket.readyState === WebSocket.OPEN) {
          socket.send(new Uint8Array(output));
        }
      } catch (error) {
        const isTooLarge = Error.isError(error) && error.name === "CoreTooLarge";

        if (socket.readyState === WebSocket.OPEN) {
          socket.send(textOf(isTooLarge ? "memory" : "trap", String(error)));
        }
      }
    };

    const end = () => {
      core = undefined;
      socket.close();
    };

    socket.accept();
    socket.binaryType = "arraybuffer";
    socket.addEventListener("message", ({ data }) => {
      if (is(instance(ArrayBuffer), data)) {
        void answerTo(new Uint8Array(data));
      } else {
        end();
      }
    });
    socket.addEventListener("close", end);
    socket.addEventListener("error", end);

    return answer;
  }
}
