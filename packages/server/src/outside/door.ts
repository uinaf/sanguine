import type { IncomingMessage, ServerResponse } from "node:http";

import { toJsonSchema } from "@valibot/to-json-schema";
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
  descriptions,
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
  extra?: ReadonlyArray<string>,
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
          ...(extra ?? []),
          ...read.issues.slice(0, 5).map((issue) => `- ${describe(issue)}`),
        );
  };
}

const toolNames = ["start", "read", "edit", "suggest", "finish"] as const;

type ToolName = (typeof toolNames)[number];

const isToolName = (name: string): name is ToolName => Object.hasOwn(inputs, name);

const tools = new Map<ToolName, Tool>([
  ["start", newTool(inputs.start, start)],
  ["read", newTool(inputs.read, read)],
  ["edit", newTool(inputs.edit, edit, [changeForms])],
  ["suggest", newTool(inputs.suggest, suggest, [changeForms])],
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

function toolList() {
  return toolNames.map((name) => ({
    name,
    description: descriptions[name],
    inputSchema: toJsonSchema(inputs[name], { ignoreActions: ["max_bytes"] }),
  }));
}

/** Lists the tools for the adapter. Whoever calls it is already checked. */
export function answerList(request: IncomingMessage, response: ServerResponse): void {
  if (request.method !== "GET") {
    response.writeHead(405, {
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff",
    });
    response.end("Send a GET for the tool list.\n");

    return;
  }

  response.writeHead(200, {
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify({ tools: toolList() }));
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

  const tool = isToolName(name) ? tools.get(name) : undefined;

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
