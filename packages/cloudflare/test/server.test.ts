import { expect, test } from "vite-plus/test";

import { ask, comeIn, freePort, openTab, sees } from "../../server/test/harness.ts";
import { testHost } from "../../server/test/host-suite.ts";
import { startCloudflare } from "./harness.ts";

testHost("on Cloudflare", startCloudflare);

test("only somebody whom the app knows comes in, and nothing in the address changes who that is", async () => {
  const port = await freePort();
  const { said } = await startCloudflare(port);
  const origin = `http://localhost:${port}`;
  const forged = "as=nobody&person=ann&canvas=plan";

  expect(await comeIn({ port, origin, path: `/sanguine/canvas/plan?${forged}` })).toBe(
    "refused with 403",
  );
  expect((await ask({ port, path: `/sanguine/agents?${forged}` })).status).toBe(403);

  const maker = `/sanguine/agents/Maker?${forged}`;

  expect((await ask({ port, origin, method: "POST", path: maker })).status).toBe(403);
  expect(said()).toBe("");

  const known = "/sanguine/agents/Maker?as=ben&person=ann&agent=Held";

  expect((await ask({ port, origin, method: "POST", path: known })).status).toBe(202);

  const tab = await openTab(port, "weeks");

  await sees(() => tab.picture().objects.size, 30);
  expect([...tab.picture().objects.values()][0]?.fields[0]?.writer).toMatchObject({
    id: "Maker",
    agent: { personId: "ben" },
  });
});
