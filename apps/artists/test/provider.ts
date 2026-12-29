import { array, object, optional, parse, string, unknown } from "valibot";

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

const script = [
  ["execute", { code: "return 1" }],
  ["observe", {}],
  ["inspect", { x: 4, y: 5 }],
  ["draw", { points: [1, 2, 3], color: "white" }],
  ["draw", { points: [2, 4, 6, 8], color: "red" }],
  ["draw", { points: [1, 2, 1, 2], color: "white" }],
  ["draw", { points: [0, 0, 65, 1], color: "white" }],
  ["finish", {}],
] as const;

export class Fixture {
  twoLines = false;
  readonly offers: Array<Array<string>> = [];
  readonly parameters: Array<{ draw: unknown; inspect: unknown }> = [];
  readonly results: Array<string> = [];

  async respond(request: Request): Promise<Response> {
    const body = parse(Chat, await request.json());
    const names = body.tools.map((t) => t.function.name).sort();

    const parameters = (name: string) =>
      body.tools.find((tool) => tool.function.name === name)?.function.parameters;

    this.parameters.push({ draw: parameters("draw"), inspect: parameters("inspect") });
    const turn = this.offers.length;
    this.offers.push(names);

    const steps = this.twoLines
      ? ([
          ["observe", {}],
          ["draw", { points: [2, 4, 6, 8], color: "red" }],
          ["draw", { points: [6, 8, 9, 6], color: "white" }],
          ["finish", {}],
        ] as const)
      : script;

    if (
      body.model !== "pip" ||
      names.join(",") !== "draw,finish,inspect,observe" ||
      turn > steps.length
    ) {
      return new Response(null, { status: 403 });
    }

    const last = body.messages.at(-1);

    if (last?.role === "tool") {
      this.results.push(parse(string(), last.content));
    }

    const call = steps[turn];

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
