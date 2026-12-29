import {
  integer,
  is,
  maxValue,
  minValue,
  nonEmpty,
  number,
  parse,
  pipe,
  strictObject,
  string,
} from "valibot";

import { inkOf, type ToolInput } from "./ink.ts";

export const inputs = {
  observe: {},
  inspect: { x: { type: "integer" }, y: { type: "integer" } },
  draw: {
    points: { type: "array", items: { type: "integer" } },
    color: { type: "string", enum: ["white", "red"] },
  },
  finish: {},
};

export type Grant = { grant: string; expiresAt: number; signal: AbortSignal };

type Session = Grant & { sessionID: string };

type Action =
  | { name: "observe" | "finish" }
  | { name: "inspect"; point: { x: number; y: number } }
  | { name: "draw"; ink: ReturnType<typeof inkOf> };

type RequestAction = { name: "model" } | (Action & { messageID: string; callID: string });

export type Room = (call: Session & RequestAction) => Promise<string>;

export type Transport = (request: Request) => Promise<Response>;

const coordinate = pipe(number(), integer(), minValue(-64), maxValue(64));
const point = strictObject({ x: coordinate, y: coordinate });
const empty = strictObject({});

function action(name: string, input: ToolInput): Action | undefined {
  switch (name) {
    case "draw":
      return { name, ink: inkOf(input) };
    case "inspect":
      return { name, point: parse(point, input) };
    case "observe":
    case "finish":
      parse(empty, input);

      return { name };
    default:
      return;
  }
}

export function valid({ grant, expiresAt, signal }: Grant) {
  return (
    is(pipe(string(), nonEmpty()), grant) &&
    !signal.aborted &&
    Number.isSafeInteger(expiresAt) &&
    Date.now() < expiresAt
  );
}

export function openTurn(session: Session, room: Room, endpoint: string, send: Transport) {
  let finished = false;
  let busy = false;
  const closed = new AbortController();
  const signal = AbortSignal.any([session.signal, closed.signal]);

  const live = (id: string | null, stopped: AbortSignal) =>
    id === session.sessionID && !stopped.aborted && !signal.aborted && valid(session);

  async function ask(call: RequestAction, stopped: AbortSignal) {
    try {
      const result = await room({
        ...session,
        ...call,
        signal: AbortSignal.any([signal, stopped]),
      });

      if (result === "disabled" || result === "denied") {
        closed.abort();
      }

      return live(session.sessionID, stopped) ? result : "disabled";
    } catch (error) {
      closed.abort();
      throw error;
    }
  }

  return {
    close: () => closed.abort(),
    finished: () => finished,
    async execute(
      name: string,
      input: ToolInput,
      context: { sessionID: string; messageID: string; id: string; signal: AbortSignal },
    ) {
      if (busy || !live(context.sessionID, context.signal)) {
        return "disabled";
      }

      let call;

      try {
        call = action(name, input);
      } catch {
        return name === "draw" ? "invalid path" : "invalid input";
      }

      if (!call) {
        return "disabled";
      }

      busy = true;

      try {
        const result = await ask(
          { ...call, messageID: context.messageID, callID: context.id },
          context.signal,
        );

        if (name === "finish" && result === "finished") {
          finished = true;
          closed.abort();
        }

        return result;
      } finally {
        busy = false;
      }
    },
    async completion(request: Request) {
      const id = request.headers.get("x-opencode-session-id");

      if (
        busy ||
        request.method !== "POST" ||
        request.url !== endpoint ||
        !live(id, request.signal)
      ) {
        return;
      }

      busy = true;

      try {
        if ((await ask({ name: "model" }, request.signal)) !== "allowed") {
          closed.abort();

          return;
        }

        if (!live(id, request.signal)) {
          return;
        }

        const response = await send(
          new Request(request, { signal: AbortSignal.any([signal, request.signal]) }),
        );

        if (!live(id, request.signal)) {
          await response.body?.cancel();

          return;
        }

        return response;
      } finally {
        busy = false;
      }
    },
  };
}
