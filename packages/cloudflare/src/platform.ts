import type { ObjectStorage } from "@sanguine.build/journal/object";

/** One end of a `WebSocketPair` of Cloudflare. */
export type ServerSocket = WebSocket & { readonly accept: () => void };

declare const WebSocketPair: new () => { readonly 0: WebSocket; readonly 1: ServerSocket };

/** What the object needs of its `ctx`. */
export type ObjectState = {
  readonly storage: ObjectStorage;
  /** Ends this instance and closes its sockets. The next request starts a new one. */
  readonly abort: (reason: string) => void;
};

/** The binding of the class `Canvas`. */
export type CanvasNamespace = {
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
