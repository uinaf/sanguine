import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { join } from "node:path";

import { CouldNotRun } from "./exit.ts";

const firstPort = 10_240;
const lastPort = 17_999;

export type Checkout = {
  root: string;
  id: string;
  port: number;
  state: string;
  storage: string;
};

export function describeCheckout(root: string, chosenPort: string | undefined): Checkout {
  const realRoot = realpathSync(root);
  const digest = createHash("sha256").update(realRoot).digest();
  const state = join(realRoot, ".sanguine");

  return {
    root: realRoot,
    id: digest.toString("hex").slice(0, 12),
    port:
      chosenPort === undefined
        ? firstPort + (digest.readUInt32BE(0) % (lastPort - firstPort + 1))
        : parsePort(chosenPort),
    state,
    storage: join(state, "storage"),
  };
}

export function thisCheckout(): Checkout {
  return describeCheckout(join(import.meta.dirname, ".."), process.env["SANGUINE_PORT"]);
}

function parsePort(text: string): number {
  const port = Number(text);

  if (!Number.isInteger(port) || port < 1024 || port > 65_535) {
    throw new CouldNotRun(`SANGUINE_PORT must be a whole number from 1024 to 65535, got "${text}"`);
  }

  return port;
}
