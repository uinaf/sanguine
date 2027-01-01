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
  pipe,
  safeParse,
  string,
  union,
  unknown,
  type InferOutput,
} from "valibot";

type Reply = { readonly status: number; readonly text: string };

const defaultVersion = "2025-11-25";
const supported = new Set(["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"]);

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
    signal: AbortSignal.timeout(30_000),
    headers:
      tool === undefined
        ? { accept: "application/json" }
        : { accept: "text/plain", "content-type": "application/json" },
    ...(tool === undefined ? null : { body: JSON.stringify(args ?? {}) }),
  });

  return { status: response.status, text: await response.text() };
}

const lost: Readonly<Record<string, string>> = {
  start: " A run may be open already. Ask the person to stop it before you start another.",
  edit: " Do not send this call again, because it may already be saved.",
  suggest: " Do not send this call again, because it may already be saved.",
};

const cannotReach = (tool = ""): string =>
  `Could not reach the board at ${origin}; start it with: pnpm board.${lost[tool] ?? ""}`;

async function list(id: Id): Promise<void> {
  try {
    const reply = await ask("GET");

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
  } catch {
    error(id, -32_603, cannotReach());
  }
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
          text: cannotReach(name),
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

const open = new Set<Promise<void>>();

input.on("line", (line) => {
  if (line.trim() === "") {
    return;
  }

  const answer = handle(line)
    .catch(() => {
      error(null, -32_603, "The adapter could not answer this call.");
    })
    .finally(() => open.delete(answer));

  open.add(answer);
});

input.on("close", () => {
  void Promise.all(open).then(() => process.exit(0));
});

process.stdout.on("error", () => {
  process.exit(0);
});
