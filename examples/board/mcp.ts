import { createInterface } from "node:readline";

import {
  array,
  literal,
  looseObject,
  null_,
  number,
  object,
  optional,
  parseJson,
  picklist,
  pipe,
  safeParse,
  string,
  union,
  unknown,
  type InferOutput,
} from "valibot";

type Reply = { readonly status: number; readonly text: string };

const versions = picklist(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"]);
const defaultVersion = "2025-11-25";
const supported = new Set<string>(versions.options);

const IdSchema = union([string(), number(), null_()]);

type Id = InferOutput<typeof IdSchema>;

const Json = pipe(string(), parseJson());

const Message = object({
  jsonrpc: literal("2.0"),
  id: optional(IdSchema),
  method: string(),
  params: optional(unknown()),
});

const InitializeParams = object({ protocolVersion: optional(string()) });

const CallParams = object({
  name: string(),
  arguments: optional(looseObject({})),
});

type CallParams = InferOutput<typeof CallParams>;

type Args = NonNullable<CallParams["arguments"]>;

const ToolList = object({ tools: array(unknown()) });

type Outgoing =
  | { readonly jsonrpc: "2.0"; readonly id: Id; readonly result: object }
  | {
      readonly jsonrpc: "2.0";
      readonly id: Id;
      readonly error: { readonly code: number; readonly message: string };
    };

const [address, canvas, ...rest] = process.argv.slice(2);

function stop(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

if (address === undefined || canvas === undefined || rest.length > 0) {
  stop("Use: node mcp.ts <http://localhost:4000> <canvas>");
}

function localOrigin(given: string): string {
  let url: URL;

  try {
    url = new URL(given);
  } catch {
    return stop("Use a local board address such as http://localhost:4000.");
  }

  const host = url.hostname.replaceAll(/^\[|\]$/gu, "").toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";

  if (
    url.protocol !== "http:" ||
    !isLocal ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    (url.pathname !== "/" && url.pathname !== "")
  ) {
    return stop("Use only a local board address such as http://localhost:4000.");
  }

  return url.origin;
}

const origin = localOrigin(address);
const base = `${origin}/sanguine/canvas/${encodeURIComponent(canvas)}`;

function write(message: Outgoing): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function result(id: Id, value: object): void {
  write({ jsonrpc: "2.0", id, result: value });
}

function error(id: Id, code: number, message: string): void {
  write({ jsonrpc: "2.0", id, error: { code, message } });
}

async function ask(method: "GET" | "POST", tool?: string, args?: Args): Promise<Reply> {
  const url = tool === undefined ? `${base}/tools` : `${base}/tools/${encodeURIComponent(tool)}`;

  const response = await fetch(url, {
    method,
    redirect: "error",
    headers:
      tool === undefined
        ? { accept: "application/json" }
        : { accept: "text/plain", "content-type": "application/json" },
    ...(tool === undefined ? null : { body: JSON.stringify(args ?? {}) }),
  });

  return { status: response.status, text: await response.text() };
}

const cannotReach = (risky: boolean): string =>
  `Could not reach the board at ${origin}. Start it with: pnpm board.${risky ? " Do not send this call again; it may already be saved. Check the board first." : ""}`;

async function list(id: Id): Promise<void> {
  let reply: Reply;

  try {
    reply = await ask("GET");
  } catch {
    error(id, -32_603, cannotReach(false));

    return;
  }

  if (reply.status !== 200) {
    error(id, -32_603, reply.text.trim() || `The board at ${origin} answered ${reply.status}.`);

    return;
  }

  const json = safeParse(Json, reply.text);
  const body = json.success ? safeParse(ToolList, json.output) : undefined;

  if (body === undefined || !body.success) {
    error(id, -32_603, `The board at ${origin} gave no tool list.`);

    return;
  }

  result(id, { tools: body.output.tools });
}

async function call(id: Id, params: CallParams): Promise<void> {
  const name = params.name;

  try {
    const reply = await ask("POST", name, params.arguments ?? {});
    result(id, {
      content: [{ type: "text", text: reply.text }],
      ...(reply.status === 200 ? null : { isError: true }),
    });
  } catch {
    result(id, {
      content: [
        {
          type: "text",
          text: cannotReach(name === "edit" || name === "suggest"),
        },
      ],
      isError: true,
    });
  }
}

async function handle(line: string): Promise<void> {
  const json = safeParse(Json, line);

  if (!json.success) {
    error(null, -32_700, "Parse error");

    return;
  }

  const read = safeParse(Message, json.output);

  if (!read.success) {
    error(null, -32_600, "Invalid request");

    return;
  }

  const message = read.output;

  if (message.id === undefined) {
    return;
  }

  const id = message.id;

  switch (message.method) {
    case "initialize": {
      const params = safeParse(InitializeParams, message.params);
      const asked = params.success ? params.output.protocolVersion : undefined;
      const protocolVersion = asked !== undefined && supported.has(asked) ? asked : defaultVersion;

      result(id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "sanguine-board", version: "0.0.0" },
      });
      break;
    }

    case "ping":
      result(id, {});
      break;
    case "tools/list":
      await list(id);
      break;
    case "tools/call": {
      const params = safeParse(CallParams, message.params);

      if (!params.success) {
        error(id, -32_602, "tools/call needs a tool name.");

        break;
      }

      await call(id, params.output);
      break;
    }

    default:
      error(id, -32_601, `Method not found: ${message.method}`);
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });

input.on("line", (line) => {
  if (line.trim() !== "") {
    void handle(line);
  }
});

input.on("close", () => {
  process.exit(0);
});

process.stdout.on("error", () => {
  process.exit(0);
});
