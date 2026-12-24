import { randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";

const firstPort = 2048;
const count = 4096;
const mostTries = 100;

const pickPort = (): number => firstPort + randomInt(count);

/**
 * Finds a port for a server that stops and starts again. A second port stays open until this process
 * ends and stands for the first one, so no other lab takes it while the server is down. Both are
 * below the ports of `tools/checkout.ts` and those that the system gives out.
 */
export async function reservePort(pick = pickPort): Promise<number> {
  let problem: unknown;

  for (let tries = 0; tries < mostTries; tries += 1) {
    const port = pick();
    const [keeper, probe] = [createServer().unref(), createServer()];

    try {
      await once(keeper.listen(port + count, "127.0.0.1"), "listening");
      await once(probe.listen(port, "127.0.0.1"), "listening");
      probe.close();
      await once(probe, "close");

      return port;
    } catch (error) {
      problem = error;
      keeper.close();
    }
  }

  throw new Error(`no free port after ${mostTries} tries`, { cause: problem });
}
