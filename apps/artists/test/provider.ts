import { array, object, optional, parse, string, unknown } from "valibot";

import type { ToolInput } from "../src/ink.ts";

export const endpoint = "https://fixture.invalid/v1/chat/completions";

const Chat = object({
  model: string(),
  tools: array(object({ function: object({ name: string(), parameters: unknown() }) })),
  messages: array(object({ role: string(), content: unknown(), tool_call_id: optional(string()) })),
});

export async function lastTool(request: Request) {
  const { messages } = parse(Chat, await request.json());

  return messages.findLast((message) => message.role === "tool");
}

type Script = ReadonlyArray<readonly [name: string, input: ToolInput]>;

const drawing: Script = [
  ["execute", { code: "return 1" }],
  ["observe", { plan: "One feather." }],
  ["inspect", { x: 4, y: 5 }],
  ["draw", { part: "feather", ends: "open", points: [1, 2, 3], color: "white" }],
  ["draw", { part: "feather", ends: "open", points: [2, 4, 6, 8], color: "red" }],
  ["draw", { part: "eye", ends: "closed", points: [0, -20, 20, 0, 0, 20, -20, 0], color: "red" }],
  ["draw", { part: "feather", ends: "open", points: [1, 2, 1, 2], color: "white" }],
  ["draw", { part: "feather", ends: "open", points: [0, 0, 65, 1], color: "white" }],
  ["finish", {}],
];

const strokes = (count: number): Script => [
  ["observe", { plan: "Lines." }],
  ...Array.from({ length: count }, (_, i): Script[number] => [
    "draw",
    { part: "line", ends: "open", points: [0, i, 10, i], color: "white" },
  ]),
  ["finish", {}],
];

const scripts = new Map<string, Script>([
  ["nine", strokes(9)],
  ["ten", strokes(10)],
  [
    "back",
    [
      ["observe", { plan: "One line." }],
      ["draw", { part: "line", ends: "closed", points: [0, 0, 0, 30, 0, 0], color: "white" }],
      ["finish", {}],
    ],
  ],
]);

/** Answers like a model from a fixed script. No model takes part. */
export class Fixture {
  script = drawing;
  /** The calls that the script asked for, also those that OpenCode did not run. */
  readonly asked: Array<string> = [];
  readonly offers: Array<Array<string>> = [];
  readonly parameters: Array<{ draw: unknown; inspect: unknown }> = [];
  readonly results: Array<string> = [];
  readonly stalled: Array<Request> = [];
  readonly reached = Promise.withResolvers<void>();

  follow(trial: string) {
    this.script = scripts.get(trial) ?? drawing;
  }

  /** Takes a request and never answers, not even when the request is cancelled. */
  stall(request: Request): Promise<Response> {
    this.stalled.push(request);
    this.reached.resolve();

    return new Promise(() => {});
  }

  async respond(request: Request): Promise<Response> {
    this.reached.resolve();
    const body = parse(Chat, await request.json());
    const names = body.tools.map((t) => t.function.name).sort();

    const parameters = (name: string) =>
      body.tools.find((tool) => tool.function.name === name)?.function.parameters;

    this.parameters.push({ draw: parameters("draw"), inspect: parameters("inspect") });
    const turn = this.offers.length;
    this.offers.push(names);

    if (
      body.model !== "pip" ||
      names.join(",") !== "draw,finish,inspect,observe" ||
      turn > this.script.length
    ) {
      return new Response(null, { status: 403 });
    }

    const last = body.messages.at(-1);

    if (last?.role === "tool") {
      this.results.push(parse(string(), last.content));
    }

    const call = this.script[turn];

    if (call) {
      this.asked.push(call[0]);
    }

    const delta = call
      ? {
          tool_calls: [
            {
              index: 0,
              id: `call${turn}`,
              type: "function",
              function: { name: call[0], arguments: JSON.stringify(call[1]) },
            },
          ],
        }
      : { content: "done" };

    const event = {
      id: `response${turn}`,
      object: "chat.completion.chunk",
      created: 1,
      model: "pip",
      choices: [{ index: 0, delta, finish_reason: call ? "tool_calls" : "stop" }],
    };

    return new Response(`data: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  }
}
