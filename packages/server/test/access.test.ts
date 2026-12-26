import { createServer } from "node:http";

import { type Secrets, signPass } from "@sanguine.build/access";
import { checkSecrets } from "@sanguine.build/access/inside";
import { parse, number, object } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { otherSecret, readByHand, secret, signByHand } from "../../access/test/by-hand.ts";
import { create, edit } from "../../core/test/words.ts";
import { becomes, hears, joined, openWorld } from "../../room/test/harness.ts";
import { openAccess } from "../src/access.ts";

const canvas = "canvas";
const short = "s".repeat(31);
const person = { id: "ann", name: "Ann" };
const header = { alg: "HS256", typ: "sanguine-app+jwt" };

async function team() {
  const here = openWorld();
  const told: Array<string> = [];
  const { now } = here.clock;

  const access = openAccess({
    ...{ secrets: [secret], now },
    report: ({ error }) => {
      told.push(error.message);
    },
  });

  const server = createServer(({ headers }, response) => {
    void access.position(here.rooms, canvas, headers.authorization).then((answer) => {
      response.statusCode = answer.status;
      response.end(answer.status === 200 ? JSON.stringify(answer.place) : "");
    });
  });

  const { promise, resolve } = Promise.withResolvers<void>();

  server.listen(0, "127.0.0.1", resolve);
  await promise;
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });

  const { port } = parse(object({ port: number() }), server.address());

  const sign = (secrets: Secrets = [secret]) =>
    signPass({
      ...{ secrets, canvas, person, can: ["view"], now: now() },
      url: `http://127.0.0.1:${port}`,
    });

  const ask = (claims = {}, key = secret) => {
    const iat = Math.floor(now() / 1000);

    const signed = signByHand(
      { canvas, ask: "position", iat, exp: iat + 60, ...claims },
      header,
      key,
    );

    return access.position(here.rooms, canvas, `Bearer ${signed}`);
  };

  return { here, told, access, sign, ask };
}

test("the backend of a team gets a pass for what is stored, also when the canvas was closed", async () => {
  const { here, sign, told } = await team();

  expect(here.rooms.state(canvas)).toBe("closed");
  expect(readByHand(await sign()).claims).toMatchObject({ history: "history", position: 0 });

  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card")]));
  await hears(ann, "A1 saved");
  expect(readByHand(await sign()).claims).toMatchObject({ history: "history", position: 1 });

  const stored = Promise.withResolvers<undefined>();

  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(edit("A2/x", "ann", [create("other")]));
  await becomes(() => here.batches.length, 2);
  expect(readByHand(await sign()).claims).toMatchObject({ position: 1 });
  stored.resolve(undefined);
  await hears(ann, "A2 saved");
  expect(readByHand(await sign()).claims).toMatchObject({ position: 2 });
  expect(told).toEqual([]);
});

test("without a good proof no canvas opens, and only the operator hears why", async () => {
  const { here, told, access, sign, ask } = await team();
  let claims = 0;

  here.beforeClaim(async () => {
    claims += 1;
  });

  const iat = Math.floor(here.clock.now() / 1000);

  const answers = [
    await access.position(here.rooms, canvas, undefined),
    await access.position(here.rooms, canvas, "Basic YTpi"),
    await ask({}, otherSecret),
    await ask({ canvas: "other" }),
    await ask({ ask: "remove" }),
    await ask({ iat: iat - 120, exp: iat - 60 }),
    await ask({ exp: iat + 3600 }),
  ];

  await expect(sign([otherSecret])).rejects.toThrow("did not say where the canvas stands");
  expect(answers).toEqual(answers.map(() => ({ status: 401 })));
  expect(claims).toBe(0);
  expect(here.rooms.state(canvas)).toBe("closed");
  expect(told).toEqual(
    ["not_ours", "other_canvas", "malformed", "ended", "lives_too_long"].map(
      (why) => `a question for the position was turned away: ${why}`,
    ),
  );
});

test("when the canvas does not open there is no pass, and the operator hears it", async () => {
  const { here, told, ask } = await team();

  here.beforeClaim(async () => {
    throw new Error("the database does not answer");
  });

  const answer = ask();

  await here.stops();
  expect(await answer).toEqual({ status: 503 });
  expect(told).toEqual(["nobody can get a pass, because the canvas does not open"]);
});

test.each([
  ["a short secret", [short]],
  ["a short one behind a good one", [secret, short]],
] satisfies ReadonlyArray<[string, Secrets]>)("a server with %s does not start", (_, secrets) => {
  expect(() => openAccess({ secrets, now: Date.now, report: () => {} })).toThrow(
    "has 31 bytes and needs at least 32",
  );
});

test("a server without a secret does not start", () => {
  expect(() => {
    checkSecrets([]);
  }).toThrow("needs at least one secret");
});
