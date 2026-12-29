import type { ObjectStorage } from "@sanguine.build/journal/object";
import { instance, is } from "valibot";

export type ServerSocket = WebSocket & { readonly accept: () => void };

declare const WebSocketPair: new () => { readonly 0: WebSocket; readonly 1: ServerSocket };

export type ObjectState = { readonly storage: Pick<ObjectStorage, "sql" | "sync"> };

export type Fetcher = { readonly fetch: (request: Request) => Promise<Response> };

/** Our end of a new socket, and the answer that gives the other end to a browser. */
export function openSocket(): { readonly answer: Response; readonly socket: ServerSocket } {
  const { 0: theirs, 1: socket } = new WebSocketPair();
  const upgrade = { status: 101, webSocket: theirs };

  socket.accept();
  socket.binaryType = "arraybuffer";

  return { answer: new Response(null, upgrade), socket };
}

const hasAccept = (socket: WebSocket): socket is ServerSocket => "accept" in socket;

/** Our end of a socket that another object opened for us. */
export function takeSocket(answer: Response): ServerSocket {
  const socket = "webSocket" in answer ? answer.webSocket : undefined;

  if (!is(instance(WebSocket), socket) || !hasAccept(socket)) {
    throw new Error(`the room opened no socket: ${answer.status}`);
  }

  socket.accept();
  socket.binaryType = "arraybuffer";

  return socket;
}
