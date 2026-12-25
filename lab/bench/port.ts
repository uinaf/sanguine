import { reservePort as reserve, type Reservation } from "../../packages/testing/src/port.ts";

/**
 * The ports of the labs. `fetch` refuses some ports, and 10080 is the highest of them. From 10240 on
 * they belong to `tools/checkout.ts`, and from 18000 on to the apps of `startApp`.
 */
export const ports = { first: 10_081, last: 10_239, each: 1 };

export const reservePort = (pick?: () => number): Promise<Reservation> => reserve(ports, pick);
