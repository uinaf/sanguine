import { is, maxLength, nonEmpty, optional, parse, pipe, strictObject, string } from "valibot";

import { coordinate, inkOf, type ToolInput } from "./ink.ts";
import { coordinateSchema, noteLength, strokeNumbers } from "./limits.ts";

export const tools = {
  observe: {
    description:
      "Read the drawing area and how many strokes remain. Call once, first. " +
      "plan is your own note: the pose, what sets the subject apart, and the x,y of its joints.",
    properties: { plan: { type: "string", maxLength: noteLength.plan } },
  },
  inspect: {
    description: "Check one point. Rarely needed on an empty area.",
    properties: { x: coordinateSchema, y: coordinateSchema },
  },
  draw: {
    description:
      "Draw one pen stroke through 2 to 24 points, listed as [x1,y1,x2,y2,...]. " +
      "x grows to the right and y grows DOWN. part names what the stroke is. " +
      "ends closed joins the last point to the first, for an outline; open leaves a line. " +
      "The stroke passes through every point. Gentle turns come out round, turns sharper than " +
      "a right angle come out pointed. Call it once per reply and wait for the answer.",
    properties: {
      part: { type: "string", maxLength: noteLength.part },
      points: {
        type: "array",
        items: coordinateSchema,
        minItems: strokeNumbers.min,
        maxItems: strokeNumbers.max,
      },
      ends: { type: "string", enum: ["open", "closed"] },
      color: { type: "string", enum: ["white", "red"] },
    },
  },
  finish: {
    description: "End the drawing. Call once, when no strokes remain or the picture is complete.",
    properties: {},
  },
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

const point = strictObject({ x: coordinate, y: coordinate });
const empty = strictObject({});
const note = strictObject({ plan: optional(pipe(string(), maxLength(noteLength.plan))) });

function action(name: string, input: ToolInput): Action | undefined {
  switch (name) {
    case "draw":
      return { name, ink: inkOf(input) };
    case "inspect":
      return { name, point: parse(point, input) };
    case "observe":
      parse(note, input);

      return { name };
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
      if (!live(context.sessionID, context.signal)) {
        return "disabled";
      }

      if (busy) {
        return "busy";
      }

      let call;

      try {
        call = action(name, input);
      } catch {
        return name === "draw"
          ? "invalid path: send 2 to 24 points as an even list of integers from -64 to 64, no point twice in a row"
          : "invalid input";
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
