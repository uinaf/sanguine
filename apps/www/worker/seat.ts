import { Buffer } from "node:buffer";

import { may, type Pass } from "@sanguine.build/access";
import {
  decodeClientMessage,
  decodeServerMessage,
  encodeServerMessage,
  ReconnectReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { instance, is, string } from "valibot";

import { passMessageBytes, sockets } from "./limits.ts";
import type { ServerSocket } from "./platform.ts";

/**
 * `left`: the page said goodbye. `lost`: it was in the room, and may still be there behind a broken
 * network. `failed`: it never got in. `ended`: this host ended it.
 */
export type End = "left" | "lost" | "failed" | "ended";

export type Seat = {
  /** The same page comes again. For the place that is a broken network. */
  readonly close: () => void;
  /** The page comes back with a new pass. */
  readonly askAgain: () => void;
};

export type SeatOptions = {
  readonly page: ServerSocket;
  readonly read: (signed: string) => Promise<Pass | undefined>;
  /** Asked once, with a good pass. It gives the reason when there is no place for this page. */
  readonly take: (pass: Pass, page: string, seat: Seat) => ReconnectReason | undefined;
  readonly openRoom: () => Promise<ServerSocket>;
  readonly over: (end: End) => void;
  readonly report: (error: Error) => void;
};

function bytesOf(kind: ServerMessageKind): Uint8Array<ArrayBuffer> {
  const message = encodeServerMessage({ kind });

  if (!message.ok) {
    throw new Error(`cannot encode ${kind.case}`);
  }

  return new Uint8Array(message.bytes);
}

export function turnAway(page: ServerSocket, reason: ReconnectReason): void {
  if (page.readyState === WebSocket.OPEN) {
    page.send(bytesOf({ case: "reconnect", value: { reason } }));
  }

  page.close();
}

type Given = { readonly from: string; readonly pass: string; readonly page: string };

function passIn(data: ArrayBuffer): Given | undefined {
  const read =
    data.byteLength <= passMessageBytes ? decodeClientMessage(new Uint8Array(data)) : undefined;

  const kind = read?.ok === true ? read.value.kind : undefined;

  if (kind?.case === "hello") {
    return {
      from: kind.case,
      pass: kind.value.pass,
      page: Buffer.from(kind.value.page).toString("hex"),
    };
  }

  return kind?.case === "newPass"
    ? { from: kind.case, pass: kind.value.pass, page: "" }
    : undefined;
}

function isWelcome(data: ArrayBuffer | string): boolean {
  const read = is(string(), data) ? undefined : decodeServerMessage(new Uint8Array(data));

  return read?.ok === true && read.value.kind.case === "welcome";
}

const goodbyes: ReadonlySet<number> = new Set([1000, 1001, 1005]);

/**
 * One page between its socket and the room. Both check its pass, and the room asks for the next one.
 */
export function openSeat({ page, read, take, openRoom, over, report }: SeatOptions): void {
  let room: ServerSocket | undefined;
  let pass: Pass | undefined;
  let state: "hello" | "opening" | "open" | "closed" = "hello";
  let isRenewing = false;
  let isIn = false;
  let timer = setTimeout(leave, sockets.helloMs, "ended");

  const isGood = (next = pass): next is Pass =>
    next !== undefined && may(next, "join", { now: Date.now(), position: 0 }) === "yes";

  const isClosed = (): boolean => state === "closed";

  function leave(end: End): void {
    if (state === "closed") {
      return;
    }

    state = "closed";
    clearTimeout(timer);
    page.close();
    room?.close();
    over(isIn || end === "left" ? end : "failed");
  }

  function refuse(): void {
    if (state !== "closed") {
      turnAway(page, ReconnectReason.passNeeded);
      leave("ended");
    }
  }

  function fail(error: Error): void {
    if (state !== "closed") {
      report(error);
      leave("lost");
    }
  }

  function send(to: ServerSocket, data: ArrayBuffer | string): void {
    if (to.bufferedAmount > sockets.queuedBytes) {
      leave("lost");
    } else if (to.readyState === WebSocket.OPEN) {
      to.send(data);
    }
  }

  function hold(next: Pass): void {
    pass = next;
    clearTimeout(timer);
    timer = setTimeout(refuse, next.endsAt - Date.now());
  }

  async function enter(hello: ArrayBuffer, signed: string, id: string): Promise<void> {
    const first = await read(signed);

    if (isClosed()) {
      return;
    }

    if (!isGood(first)) {
      refuse();

      return;
    }

    const reason = take(first, id, { close: () => leave("lost"), askAgain: refuse });

    if (reason !== undefined) {
      turnAway(page, reason);
      leave("ended");

      return;
    }

    const opened = await openRoom();

    if (isClosed()) {
      opened.close();

      return;
    }

    room = opened;

    if (!isGood(first)) {
      refuse();

      return;
    }

    hold(first);
    state = "open";
    opened.addEventListener("message", ({ data }: MessageEvent<ArrayBuffer | string>) => {
      if (isGood()) {
        isIn ||= isWelcome(data);
        send(page, data);
      } else {
        refuse();
      }
    });
    opened.addEventListener("close", () => leave("lost"));
    opened.addEventListener("error", () => leave("lost"));
    opened.send(hello);
  }

  async function renew(to: ServerSocket, message: ArrayBuffer, signed: string): Promise<void> {
    if (isRenewing) {
      refuse();

      return;
    }

    isRenewing = true;

    try {
      const next = await read(signed);

      if (isClosed()) {
        return;
      }

      if (isGood(next) && next.can.has("edit") === pass?.can.has("edit")) {
        hold(next);
        send(to, message);
      } else {
        refuse();
      }
    } finally {
      isRenewing = false;
    }
  }

  page.addEventListener("message", ({ data }: MessageEvent<unknown>) => {
    const isBinary = is(instance(ArrayBuffer), data);
    const given = isBinary ? passIn(data) : undefined;

    if (state === "hello" && isBinary && given?.from === "hello") {
      state = "opening";
      clearTimeout(timer);
      timer = setTimeout(leave, sockets.answerMs, "ended");
      enter(data, given.pass, given.page).catch((cause: unknown) => {
        fail(new Error("a page did not get in", { cause }));
      });
    } else if (state !== "open" || room === undefined) {
      leave("ended");
    } else if (!isGood()) {
      refuse();
    } else if (isBinary && given?.from === "newPass") {
      renew(room, data, given.pass).catch((cause: unknown) => {
        fail(new Error("a new pass could not be read", { cause }));
      });
    } else if (isBinary || is(string(), data)) {
      send(room, data);
    }
  });
  page.addEventListener("close", ({ code }: CloseEvent) => {
    leave(goodbyes.has(code) ? "left" : "lost");
  });
  page.addEventListener("error", () => leave("lost"));
}
