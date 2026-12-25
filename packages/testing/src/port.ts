import { randomInt } from "node:crypto";
import { once } from "node:events";
import { createServer, type Server } from "node:net";

import { is, object, picklist } from "valibot";

export type Ports = { readonly first: number; readonly last: number };

export type Reservation = { readonly port: number; readonly free: () => void };

const NoSuchAddress = object({ code: picklist(["EADDRNOTAVAIL", "EAFNOSUPPORT"]) });
const mostTries = 1000;

async function probe(port: number, address: string): Promise<void> {
  const gate = createServer();

  await once(gate.listen(port, address), "listening");
  gate.close();
  await once(gate, "close");
}

async function probeBoth(port: number): Promise<void> {
  await probe(port, "127.0.0.1");
  await probe(port, "::1").catch((error: unknown) => {
    if (!is(NoSuchAddress, error)) {
      throw error;
    }
  });
}

/**
 * Finds a port for a server that stops and starts again. Take a range below 32,768: above, a system
 * gives ports to any program that asks for one. A second port, below the whole range, stays open and
 * stands for the first one, so nobody else who asks here gets it while the server is down.
 */
export async function reservePort(
  { first, last }: Ports,
  pick = () => randomInt(first, last + 1),
): Promise<Reservation> {
  const count = last - first + 1;
  let problem: unknown;

  for (let tries = 0; tries < mostTries; tries += 1) {
    const port = pick();
    const keeper: Server = createServer().unref();

    try {
      await once(keeper.listen(port - count, "127.0.0.1"), "listening");
      await probeBoth(port);

      return { port, free: () => void keeper.close() };
    } catch (error) {
      problem = error;
      keeper.close();
    }
  }

  throw new Error(`no free port after ${mostTries} tries`, { cause: problem });
}
