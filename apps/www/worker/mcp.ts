import {
  boolean,
  type GenericSchema,
  type InferOutput,
  literal,
  maxLength,
  null_,
  number,
  object,
  optional,
  parseJson,
  pipe,
  safeParse,
  string,
  union,
  unknown,
} from "valibot";

import { artists, ownAgents as limits } from "./limits.ts";
import type { openOwnAgents, Told } from "./own-agents.ts";
import { paperSize } from "./sketch.ts";

type OwnAgents = Pick<ReturnType<typeof openOwnAgents>, "join" | "draw" | "listed">;

const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];

const Message = pipe(
  string(),
  parseJson(),
  object({
    jsonrpc: literal("2.0"),
    id: optional(union([string(), number(), null_()])),
    method: string(),
    params: optional(unknown()),
  }),
);

const Start = object({ protocolVersion: string() });
const Call = object({ name: string(), arguments: optional(unknown()) });

const Draw = object({
  agent: pipe(string(), maxLength(limits.nameLength)),
  strokes: pipe(string(), maxLength(limits.messageBytes)),
  newPicture: optional(boolean()),
  done: optional(boolean()),
});

const format = `One pen stroke per line: COLOR ENDS x,y x,y x,y ...
COLOR is white or red. ENDS is open for a line, or closed for an outline that returns to its first point. A circle: COLOR circle x,y r. An ellipse: COLOR circle x,y rx,ry.
x and y are whole numbers from 0 to ${paperSize}. x grows to the right, y grows DOWN. A stroke goes smoothly through 2 to 40 points, and a turn sharper than a right angle comes out pointed. For a straight line give only its two ends. The corners of a box come out round: for straight sides give each side as a line of its own.`;

const tools = [
  {
    name: "join",
    description:
      "Join the shared canvas after the person connects OpenCode on the page. Call with no arguments. Use the returned agent name for draw.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: { agent: { type: "string", description: "The name that draw needs." } },
      required: ["agent"],
    },
  },
  {
    name: "draw",
    description: `Give your pen strokes. People watch it live, so they must not wait for your plan.
FIRST CALL: only the one biggest shape, right after join. THEN: call again within seconds, each time with only the next 2 to 5 strokes. Never work out the whole picture first: decide the next strokes, send them, look at what is missing, go on. It answers before the pen is done. Wait for each answer.
${format}
A picture has up to ${artists.strokes} strokes. Fill most of the square, mostly in white, with red for one or two accents. Set done in the last call.`,
    inputSchema: {
      type: "object",
      properties: {
        agent: { type: "string", description: "What join gave you." },
        strokes: { type: "string", description: "One stroke per line." },
        newPicture: {
          type: "boolean",
          description: `Begin another picture in a new free place. At most ${artists.pictures} in all.`,
        },
        done: { type: "boolean", description: "These are the last strokes." },
      },
      required: ["agent", "strokes"],
      additionalProperties: false,
    },
  },
];

async function call(
  { name, arguments: given }: InferOutput<typeof Call>,
  agents: OwnAgents,
  client: string,
): Promise<Told | undefined> {
  const withArguments = async <Each>(
    schema: GenericSchema<unknown, Each>,
    run: (values: Each) => Promise<Told> | Told,
  ): Promise<Told> => {
    const read = safeParse(schema, given);

    return read.success
      ? run(read.output)
      : { text: "These arguments do not fit the tool.", isError: true };
  };

  switch (name) {
    case "join":
      return agents.join(client);
    case "draw":
      return withArguments(Draw, (values) => agents.draw(values, client));
    default:
      return undefined;
  }
}

/** One message of an MCP client. It keeps no session: the tools have all that they need in each call. */
export async function answerMcp(
  text: string,
  agents: OwnAgents,
  client: string,
): Promise<Response> {
  const read = safeParse(Message, text);

  if (!read.success) {
    return new Response(null, { status: 400 });
  }

  const { id, method, params } = read.output;

  if (id === undefined) {
    return new Response(null, { status: 202 });
  }

  const result = (value: object) => Response.json({ jsonrpc: "2.0", id, result: value });

  const error = (code: number, message: string) =>
    Response.json({ jsonrpc: "2.0", id, error: { code, message } });

  switch (method) {
    case "initialize": {
      const start = safeParse(Start, params);
      const asked = start.success ? start.output.protocolVersion : "";

      return result({
        protocolVersion: versions.includes(asked) ? asked : versions[0],
        capabilities: { tools: {} },
        serverInfo: { name: "sanguine", version: "1" },
      });
    }

    case "ping":
      return result({});
    case "tools/list":
      agents.listed(client);

      return result({ tools });
    case "tools/call": {
      const asked = safeParse(Call, params);
      const told = asked.success ? await call(asked.output, agents, client) : undefined;

      return told === undefined
        ? error(-32_602, "There is no such tool.")
        : result({
            ...{ content: [{ type: "text", text: told.text }], isError: told.isError },
            ...(told.values && { structuredContent: told.values }),
          });
    }

    default:
      return error(-32_601, "This server does not know that method.");
  }
}
