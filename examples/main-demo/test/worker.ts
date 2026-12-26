import { openCloudflare } from "../../../packages/cloudflare/test/harness.ts";
import { appPorts } from "../../../packages/testing/src/budget.ts";
import { reservePort } from "../../../packages/testing/src/port.ts";
import { builtPage } from "./built.ts";
import type { Running, Sdk } from "./places.ts";

/** The demo in the server that Cloudflare publishes. A kill ends its process, and with it the object. */
export async function startWorker(sdk: Sdk, standsAfter?: number): Promise<Running> {
  await using parts = new AsyncDisposableStack();

  const { port, free } = await reservePort(appPorts);

  parts.defer(free);

  const url = `http://localhost:${port}`;
  const agents = `${url}/sanguine/agents`;
  const worker = standsAfter === undefined ? sdk.worker : sdk.bareWorker;

  const server = await openCloudflare(port, new URL(worker, import.meta.url).pathname, {
    processEnv: standsAfter === undefined ? {} : { STANDS_AFTER: String(standsAfter) },
    ...(standsAfter !== Infinity && { page: await builtPage(sdk.plan) }),
  });

  parts.defer(server.stop);

  const wake = async () => {
    await (await fetch(agents)).text();
  };

  await wake();

  const open = parts.move();

  return {
    ...{ url, folder: server.folder, output: server.said, kill: server.kill },
    startAgent: async (name) => {
      const answer = await fetch(`${agents}/${encodeURIComponent(name)}`, {
        ...{ method: "POST", headers: { origin: url } },
      });

      if (!answer.ok) {
        throw new Error(`${name} did not start: ${(await answer.text()).trim()}`);
      }
    },
    start: async () => {
      await server.start();
      await wake();
    },
    [Symbol.asyncDispose]: () => open.disposeAsync(),
  };
}
