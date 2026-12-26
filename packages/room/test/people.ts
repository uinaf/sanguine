import { onTestFinished } from "vite-plus/test";

import { type Client, type Kept, openClient } from "../../client/src/client.ts";
import { newDevice, type TestDevice } from "../../client/test/harness.ts";
import { newCore } from "../../core/test/words.ts";
import { becomes, settle, type World } from "./harness.ts";

export type Person = {
  client: Client;
  device: TestDevice;
  dials: () => number;
  /** Sends something else on the newest connection of this page. */
  says: (message: Uint8Array) => void;
};

const numbers = new Map<string, number>();

/** The number under which a person first made the edit with this key. */
export const firstNumber = (key: string): number | undefined => numbers.get(key);

export async function arrives(here: World, author: string, kept?: Kept): Promise<Person> {
  const device = newDevice(kept);
  let dials = 0;
  let says: Person["says"] | undefined;

  const client = await openClient(
    {
      ...{ openCore: newCore, device, clock: here.clock },
      connect: ({ opened, received, closed }) => {
        const seat = here.rooms.join("canvas", {
          sender: { id: author },
          send: (bytes) => {
            queueMicrotask(() => {
              received(bytes);
            });
          },
          close: () => {
            queueMicrotask(closed);
          },
        });

        dials += 1;
        says = seat.receive;
        queueMicrotask(opened);

        return { send: seat.receive, close: seat.leave };
      },
      digest: async (content) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
      random: () => 0.5,
      newName: () => crypto.getRandomValues(new Uint8Array(16)),
      report: () => {},
    },
    () => {},
  );

  onTestFinished(() => client.close());
  await becomes(() => client.picture().connection, "live");

  const add: Client["add"] = async (...given) => {
    const key = await client.add(...given);

    numbers.set(key, (device.kept?.nextNumber ?? 1) - 1);

    return key;
  };

  return {
    ...{ client: { ...client, add }, device, dials: () => dials },
    says: (message) => says?.(message),
  };
}

const never = async () => false;

export async function passes(here: World, ms: number, isOver = never): Promise<void> {
  for (let passed = 0; passed < ms && !(await isOver()); passed += 100) {
    here.clock.pass(100);
    await settle();
  }
}
