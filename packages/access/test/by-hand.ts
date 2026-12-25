import { createHmac } from "node:crypto";

import { type InferOutput, looseObject, parse, tuple, string } from "valibot";

const Part = looseObject({});

type Part = InferOutput<typeof Part>;

const encode = (part: Part): string => Buffer.from(JSON.stringify(part)).toString("base64url");

const read = (part: string): Part =>
  parse(Part, JSON.parse(Buffer.from(part, "base64url").toString()));

const macOf = (signed: string, secret: string): string =>
  createHmac("sha256", secret).update(signed).digest("base64url");

export const secret = "a-secret-only-for-these-tests-0001";
export const otherSecret = "another-secret-for-these-tests-002";
export const start = 1_798_200_000_000;

export const ada = {
  ...{ sub: "ada", name: "Ada", canvas: "plan", history: "h1", scope: "view edit", position: 7 },
  ...{ iat: start / 1000, exp: start / 1000 + 600 },
};

const usual = { alg: "HS256", typ: "sanguine-pass+jwt" };

export function signByHand(claims: Part, header: Part = usual, key = secret): string {
  const signed = `${encode(header)}.${encode(claims)}`;

  return `${signed}.${macOf(signed, key)}`;
}

export function readByHand(token: string, key = secret): { header: Part; claims: Part } {
  const [header, claims, mac] = parse(tuple([string(), string(), string()]), token.split("."));

  if (macOf(`${header}.${claims}`, key) !== mac) {
    throw new Error("the signature does not fit");
  }

  return { header: read(header), claims: read(claims) };
}
