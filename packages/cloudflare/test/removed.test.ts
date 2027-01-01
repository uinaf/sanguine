import { parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { comeIn, freePort } from "../../server/test/harness.ts";
import { type PassHost, removal, testRemoval } from "../../server/test/removal-suite.ts";
import { Ended, Place } from "../src/backend.ts";
import { provenMs } from "../src/budget.ts";
import { startCloudflare } from "./harness.ts";

async function openObject(port: number): Promise<PassHost> {
  const { kill, start } = await startCloudflare(port, "removal-worker.ts");
  const address = `http://localhost:${port}`;

  const reached = async () => parse(Place, await (await fetch(address)).json());

  return {
    reached,
    countEntries: async () => (await reached()).position,
    endAccess: async (request) => {
      const body = JSON.stringify({ ...request, requestId: [...request.requestId] });
      const answer = await fetch(address, { method: "POST", body });

      return answer.ok
        ? parse(Ended, await answer.json())
        : Promise.reject(new Error(await answer.text()));
    },
    restart: async () => {
      await kill();
      await start();
    },
  };
}

testRemoval("on Cloudflare", openObject);

test("an object that checks passes lets nobody in whom the Worker names", async () => {
  const port = await freePort();

  await openObject(port);
  expect(await comeIn({ port, path: "/?as=ann" })).toBe("refused with 403");
  expect(await comeIn({ port, path: "/" })).toBe("open");
});

test("S3: after every start, a removal waits until an older object must be quiet, also one that is stored already", async () => {
  const host = await openObject(await freePort());
  const first = await host.endAccess(removal);

  expect(first).toMatchObject({ tag: "stored", position: 1 });
  await host.restart();

  const asked = performance.now();

  expect(await host.endAccess(removal)).toEqual(first);
  expect(performance.now() - asked).toBeGreaterThan(provenMs);
  await expect(host.endAccess({ ...removal, personId: "ann" })).rejects.toThrow("request id");
  expect(await host.reached()).toMatchObject({ position: 1 });
});
