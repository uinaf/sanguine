import type { ObjectStorage } from "@sanguine.build/journal/object";
import { instance, is } from "valibot";

/** One end of a `WebSocketPair` of Cloudflare. */
export type ServerSocket = WebSocket & { readonly accept: () => void };

declare const WebSocketPair: new () => { readonly 0: WebSocket; readonly 1: ServerSocket };

/** What the object needs of its `ctx`. */
export type ObjectState = {
  readonly storage: ObjectStorage;
  /** Ends this instance and closes its sockets. The next request starts a new one. */
  readonly abort: (reason: string) => void;
};

/** The binding of a class of Durable Objects. */
export type ObjectNamespace = {
  readonly getByName: (name: string) => {
    readonly fetch: (request: Request) => Promise<Response>;
  };
};

/** A socket for the browser, inside the answer that opens it, and our end of it. */
export function openSocket(): { readonly answer: Response; readonly socket: ServerSocket } {
  const { 0: theirs, 1: socket } = new WebSocketPair();
  const upgrade = { status: 101, webSocket: theirs };

  return { answer: new Response(null, upgrade), socket };
}

const hasAccept = (socket: WebSocket): socket is ServerSocket => "accept" in socket;

/** Our end of the socket that another object opened for us. Nothing when it opened none. */
export function takeSocket(answer: Response): ServerSocket | undefined {
  const socket = "webSocket" in answer ? answer.webSocket : undefined;

  return is(instance(WebSocket), socket) && hasAccept(socket) ? socket : undefined;
}
