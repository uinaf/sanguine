import { number, object, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { comeIn, freePort } from "../../server/test/harness.ts";
import { type PassHost, removal, testRemoval } from "../../server/test/removal-suite.ts";
import { Ended, Place } from "../src/backend.ts";
import { marginMs, provenMs } from "../src/budget.ts";
import { claims } from "../../room/src/budget.ts";
import { startCloudflare } from "./harness.ts";

const Status = object({ now: number(), sleeping: number() });

async function openObject(port: number, { fast = true } = {}): Promise<PassHost> {
  const { kill, start } = await startCloudflare(port, "removal-worker.ts");
  const address = `http://localhost:${port}`;

  const reached = async () => parse(Place, await (await fetch(address)).json());

  const status = async () => parse(Status, await (await fetch(`${address}/test/status`)).json());

  const advance = async (ms: number) => {
    expect((await fetch(`${address}/test/clock?by=${ms}`)).ok).toBe(true);
  };

  const withClock = async (asking: Promise<Response>): Promise<Response> => {
    let settled = false;

    const answer = asking.finally(() => {
      settled = true;
    });

    answer.catch(() => {});

    while (!settled) {
      const { sleeping } = await status();

      if (sleeping > 0) {
        await advance(claims.lastsMs + marginMs);
      }
    }

    return answer;
  };

  return {
    reached,
    countEntries: async () => (await reached()).position,
    endAccess: async (request) => {
      const body = JSON.stringify({ ...request, requestId: [...request.requestId] });
      const asking = fetch(address, { method: "POST", body });
      const answer = fast ? await withClock(asking) : await asking;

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
  const host = await openObject(await freePort(), { fast: false });
  const first = await host.endAccess(removal);

  expect(first).toMatchObject({ tag: "stored", position: 1 });
  await host.restart();

  const asked = performance.now();

  expect(await host.endAccess(removal)).toEqual(first);
  expect(performance.now() - asked).toBeGreaterThan(provenMs);
  await expect(host.endAccess({ ...removal, personId: "ann" })).rejects.toThrow("request id");
  expect(await host.reached()).toMatchObject({ position: 1 });
});
