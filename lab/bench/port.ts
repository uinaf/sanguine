import { randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";

/**
 * The ports of the labs. `fetch` refuses some ports, and 10080 is the highest of them. From 10240 on
 * they belong to `tools/checkout.ts`, and above those the system gives them out.
 */
export const ports = { first: 10_081, last: 10_239 };

const count = ports.last - ports.first + 1;
const mostTries = 1000;

const pickPort = (): number => randomInt(ports.first, ports.last + 1);

export type Reservation = { port: number; free: () => void };

/**
 * Finds a port for a server that stops and starts again. A second port, below all of these, stays
 * open and stands for the first one, so no other lab takes it while the server is down.
 */
export async function reservePort(pick = pickPort): Promise<Reservation> {
  let problem: unknown;

  for (let tries = 0; tries < mostTries; tries += 1) {
    const port = pick();
    const [keeper, probe] = [createServer().unref(), createServer()];

    try {
      await once(keeper.listen(port - count, "127.0.0.1"), "listening");
      await once(probe.listen(port, "127.0.0.1"), "listening");
      probe.close();
      await once(probe, "close");

      return { port, free: () => void keeper.close() };
    } catch (error) {
      problem = error;
      keeper.close();
    }
  }

  throw new Error(`no free port after ${mostTries} tries`, { cause: problem });
}
