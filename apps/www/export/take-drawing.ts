import { type ClientMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import { openServerMessage } from "@sanguine.build/proto/v1/open";
import { pageBytes } from "@sanguine.build/proto/protocol";
import { instance, parse } from "valibot";
import { WebSocket } from "ws";

import type { DrawingFile } from "./drawing-file.ts";

export type Source = {
  /** The address of the site, such as `https://preview.sanguine.build` */
  readonly from: string;
  /** What Cloudflare Access gave a tester. */
  readonly accessToken: string;
  /** The protocol that the deployed version speaks. */
  readonly protocol: number;
};

const quietMs = 20_000;

async function enter({ from, accessToken }: Source): Promise<Record<string, string>> {
  const signedIn = { "cf-access-token": accessToken };
  const cookie = `CF_Authorization=${accessToken}`;
  const page = await fetch(from, { headers: { ...signedIn, cookie }, redirect: "manual" });
  const profile = page.headers.getSetCookie()[0]?.split(";")[0];

  await page.body?.cancel();

  if (page.status === 429) {
    throw new Error("this tester has no free browser profile. Use the account of another tester");
  }

  if (page.status !== 200 || profile === undefined) {
    throw new Error(`the site did not let us in: ${page.status}. Sign in again`);
  }

  return { ...signedIn, cookie: `${cookie}; ${profile}`, origin: new URL(from).origin };
}

async function askForPass(from: string, headers: Record<string, string>): Promise<string> {
  const url = new URL("/profile/pass", from);
  const answer = await fetch(url, { method: "POST", headers, redirect: "manual" });

  if (answer.status !== 200) {
    throw new Error(`the site gave no pass: ${answer.status}`);
  }

  return answer.text();
}

/** Reads the whole log as a page does, and changes nothing in the drawing. */
export async function takeDrawing(source: Source): Promise<DrawingFile> {
  const headers = await enter(source);
  const pass = await askForPass(source.from, headers);
  const address = new URL("/sanguine/canvas/drawing", source.from.replace(/^http/u, "ws"));
  const socket = new WebSocket(address, { headers });
  const over = Promise.withResolvers<{ history: string; entries: ReadonlyArray<string> }>();
  const entries: Array<string> = [];
  let welcome: { readonly history: string; readonly head: number } | undefined;
  let part = new Uint8Array();
  let reading = Promise.resolve();

  const say = (kind: ClientMessage["kind"]): void => {
    const message = encodeClientMessage({ oldestOpenEdit: 1, kind });

    if (!message.ok) {
      throw new Error("cannot encode a message");
    }

    socket.send(new Uint8Array(message.bytes));
  };

  const add = (position: number, entry: Uint8Array): void => {
    if (position !== entries.length + 1) {
      throw new Error(`entry ${position} came after entry ${entries.length}`);
    }

    entries.push(Buffer.from(entry).toString("base64"));
  };

  async function read(data: ArrayBuffer): Promise<void> {
    const message = await openServerMessage(new Uint8Array(data));

    if (!message.ok) {
      throw new Error(`cannot read a message: ${message.refusal.reason}`);
    }

    const { kind } = message.value;

    if (kind.case === "welcome") {
      if (kind.value.unreadUpTo !== 0) {
        throw new Error("the server itself cannot read the whole drawing");
      }

      welcome = { history: kind.value.historyId, head: kind.value.position };
    } else if (kind.case === "entries") {
      kind.value.entries.forEach((entry, index) => add(kind.value.after + index + 1, entry));
    } else if (kind.case === "part") {
      const { position, offset, size, bytes } = kind.value;

      part = offset === 0 ? new Uint8Array(size) : part;
      part.set(bytes, offset);

      if (offset + bytes.length === size) {
        add(position, part);
      }
    } else if (kind.case === "mark") {
      say(kind);
    } else if (kind.case === "reconnect") {
      throw new Error(`the server ends the connection, reason ${kind.value.reason}`);
    }

    if (welcome !== undefined && entries.length >= welcome.head) {
      over.resolve({ history: welcome.history, entries });
    }
  }

  const timer = setTimeout(() => {
    over.reject(new Error(`the server went quiet after entry ${entries.length}`));
  }, quietMs);

  socket.binaryType = "arraybuffer";
  socket.addEventListener("open", () => {
    say({
      case: "hello",
      value: {
        ...{ protocol: source.protocol, clientId: "", historyId: "", position: 0, pass },
        page: crypto.getRandomValues(new Uint8Array(pageBytes)),
      },
    });
  });
  socket.addEventListener("message", ({ data }) => {
    timer.refresh();
    reading = reading.then(() => read(parse(instance(ArrayBuffer), data))).catch(over.reject);
  });
  socket.addEventListener("error", ({ error }) => over.reject(error));
  socket.addEventListener("close", () => {
    void reading.then(() => {
      over.reject(new Error(`the connection ended after entry ${entries.length}`));
    });
  });

  try {
    const taken = await over.promise;

    return {
      ...{ file: "sanguine-drawing-1", from: source.from, takenAt: new Date().toISOString() },
      ...{ history: taken.history, entries: [...taken.entries] },
    };
  } finally {
    clearTimeout(timer);
    socket.close();
  }
}
