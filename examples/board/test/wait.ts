import { setTimeout as sleep } from "node:timers/promises";

export async function until<T>(
  read: () => T | Promise<T>,
  isDone: (value: T) => boolean,
  what: string,
  timeoutMs = 15_000,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  let value = await read();

  while (!isDone(value)) {
    if (performance.now() > deadline) {
      throw new Error(`timed out waiting for ${what}; last saw ${JSON.stringify(value)}`);
    }

    await sleep(20);
    value = await read();
  }

  return value;
}
