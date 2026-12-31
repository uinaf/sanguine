import type { IncomingMessage, ServerResponse } from "node:http";

import {
  type BaseIssue,
  getDotPath,
  type GenericSchema,
  type InferOutput,
  safeParse,
} from "valibot";

import { call } from "../budget.ts";
import { type Answer, invalid } from "./say.ts";
import {
  answered,
  type At,
  changeForms,
  edit,
  finish,
  inputs,
  read,
  start,
  suggest,
} from "./tools.ts";

type Tool = (at: At, given: string) => Promise<Answer>;

const statuses = { done: 200, refused: 409, invalid: 400 } as const;

const describe = (issue: BaseIssue<unknown>): string =>
  [getDotPath(issue), issue.message]
    .filter((part) => part !== null)
    .join(": ")
    .slice(0, call.wordChars);

function newTool<Input extends GenericSchema>(
  schema: Input,
  work: (at: At, input: InferOutput<Input>) => Answer | Promise<Answer>,
  help?: (issues: ReadonlyArray<BaseIssue<unknown>>) => ReadonlyArray<string>,
): Tool {
  return async (at, given) => {
    let input: unknown;

    try {
      input = JSON.parse(given);
    } catch {
      return invalid("Not done: invalid. The body is no JSON.");
    }

    const read = safeParse(schema, input);

    return read.success
      ? answered(() => work(at, read.output))
      : invalid(
          "Not done: invalid. The call has the wrong form.",
          ...(help?.(read.issues) ?? []),
          ...read.issues.slice(0, 5).map((issue) => `- ${describe(issue)}`),
        );
  };
}

const changeHelp = (issues: ReadonlyArray<BaseIssue<unknown>>): ReadonlyArray<string> =>
  issues.some((issue) => getDotPath(issue)?.startsWith("changes") === true) ? [changeForms] : [];

const tools = new Map<string, Tool>([
  ["start", newTool(inputs.start, start)],
  ["read", newTool(inputs.read, read)],
  ["edit", newTool(inputs.edit, edit, changeHelp)],
  ["suggest", newTool(inputs.suggest, suggest, changeHelp)],
  ["finish", newTool(inputs.finish, finish)],
]);

async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const parts: Array<Uint8Array> = [];
  let bytes = 0;

  for await (const part of request) {
    const piece = Buffer.from(part);

    bytes += piece.byteLength;

    if (bytes > call.bodyBytes) {
      return undefined;
    }

    parts.push(piece);
  }

  return Buffer.concat(parts).toString();
}

let open = 0;

/** `POST …/tools/edit` for one canvas. Whoever calls it is already checked. */
export async function answerCall(
  at: At,
  name: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const say = (status: number, text: string) => {
    response.writeHead(status, {
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
      ...(status === 413 ? { connection: "close" } : null),
    });
    response.end(`${text}\n`);
  };

  const tool = tools.get(name);

  if (tool === undefined) {
    say(404, `There is no such tool. There are: ${[...tools.keys()].join(", ")}.`);
  } else if (request.method !== "POST") {
    say(405, "Send a POST with JSON.");
  } else if (!/^application\/json(?:;|$)/iu.test(request.headers["content-type"] ?? "")) {
    say(415, 'Send JSON, with "content-type: application/json".');
  } else if (open >= call.open) {
    say(503, `This server has ${call.open} calls open, and this one did nothing. Try again later.`);
  } else {
    open += 1;

    try {
      const body = await readBody(request);

      if (body === undefined) {
        say(
          413,
          `One call has at most ${call.bodyBytes} bytes. Send your changes in several calls.`,
        );
      } else {
        const { tag, text } = await tool(at, body);

        say(statuses[tag], text);
      }
    } finally {
      open -= 1;
    }
  }
}
