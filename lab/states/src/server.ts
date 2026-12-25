import { createServer as createHttpServer } from "node:http";
import { join } from "node:path";

import { decodeClientMessage, type ServerMessageKind } from "@sanguine.build/proto/v1";
import { createServer } from "vite";
import { is, number, object } from "valibot";
import { WebSocketServer } from "ws";

import { withoutReload } from "../../../examples/main-demo/page.ts";
import { encode } from "./script.ts";
import { type List, listPath, wirePath } from "./shape.ts";
import { type State, states } from "./states.ts";

const repeatMs = 2000;
const agentsPath = "/sanguine/agents";
const planner = { name: "Planner", task: "Move every task one week later" };
const root = join(import.meta.dirname, "../../..");

const proofOf = ({ proof }: State): string =>
  "gap" in proof ? `Gap: ${proof.gap}` : `Real room: ${proof.test}`;

const list = (): List =>
  states.map((state) => ({
    ...{ name: state.name, group: state.group, proof: proofOf(state) },
    setup: state.setup ?? {},
  }));

function findState(url: string): { state: State; visit: string } | undefined {
  const [name, visit = ""] = url.startsWith(wirePath) ? url.slice(wirePath.length).split("/") : [];
  const state = states.find((each) => each.name === name);

  return state === undefined ? undefined : { state, visit };
}

const findByPage = (page = "http://localhost"): State | undefined =>
  states.find(({ name }) => name === new URL(page).searchParams.get("state"));

export async function startStates(port: number): Promise<AsyncDisposable & { url: string }> {
  const vite = await createServer({
    ...{ root, configFile: false, appType: "mpa", logLevel: "error" },
    plugins: [withoutReload],
    cacheDir: join(import.meta.dirname, "../node_modules/.vite"),
    server: { middlewareMode: true, hmr: false, ws: false },
  });

  const wires = new WebSocketServer({ noServer: true });
  const visits = new Map<string, number>();

  const http = createHttpServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");

    if (pathname === listPath) {
      response.setHeader("content-type", "application/json").end(JSON.stringify(list()));
    } else if (pathname === agentsPath) {
      const agent = findByPage(request.headers.referer)?.server.agent;
      const known = agent === undefined ? [] : [{ canvas: "street-party", ...planner, ...agent }];

      response.setHeader("content-type", "application/json").end(JSON.stringify(known));
    } else if (pathname === `${agentsPath}/${planner.name}`) {
      response.writeHead(409).end(`${planner.name} still works.`);
    } else {
      request.url = pathname === "/" ? "/lab/states/index.html" : (request.url ?? "/");
      vite.middlewares(request, response);
    }
  });

  http.on("upgrade", (request, socket, head) => {
    const found = findState(request.url ?? "");
    const connection = (visits.get(found?.visit ?? "") ?? 0) + 1;

    if (found === undefined) {
      socket.destroy();

      return;
    }

    const { visit, state } = found;
    const { door = () => true, script } = state.server;

    visits.set(visit, connection);

    if (!door(connection)) {
      socket.destroy();

      return;
    }

    wires.handleUpgrade(request, socket, head, (wire) => {
      const tell = (kind: ServerMessageKind) => {
        wire.send(encode(kind));
      };

      const line = {
        tell,
        repeat: (kind: ServerMessageKind) => {
          tell(kind);

          const timer = setInterval(tell, repeatMs, kind);

          wire.once("close", () => {
            clearInterval(timer);
          });
        },
        close: () => {
          wire.close();
        },
      };

      wire.on("message", (data: Buffer, isBinary) => {
        if (!isBinary) {
          return;
        }

        const message = decodeClientMessage(new Uint8Array(data));

        if (!message.ok) {
          throw new Error("the page sent a message that the schema refuses");
        }

        script(message.value.kind, line, connection);
      });
    });
  });

  await new Promise<void>((resolve) => {
    http.listen(port, "127.0.0.1", resolve);
  });

  const address = http.address();
  const taken = is(object({ port: number() }), address) ? address.port : port;

  return {
    url: `http://localhost:${taken}`,
    [Symbol.asyncDispose]: async () => {
      for (const wire of wires.clients) {
        wire.terminate();
      }

      http.closeAllConnections();
      await new Promise((resolve) => {
        http.close(resolve);
      });
      await vite.close();
    },
  };
}
