import { Buffer } from "node:buffer";

import { type Tester, verify } from "./access.ts";
import { type Config, type Env, readConfig } from "./config.ts";
import { type Action, askAsOwner, askEntrance, canvasPath, type OwnerAction } from "./entrance.ts";
import { ownAgents } from "./limits.ts";

export { Checker } from "@sanguine.build/cloudflare/checker";

export { Canvas, Entrance } from "./entrance.ts";

const deny = (status: number, why: string | null = null): Response =>
  new Response(why, { status, headers: { "Cache-Control": "no-store" } });

const actions: ReadonlyMap<string, { readonly action: Action; readonly method: string }> = new Map([
  ["/profile/pass", { action: "pass", method: "POST" }],
  ["/agents/add", { action: "add-agent", method: "POST" }],
  ["/agents/code", { action: "invite-agent", method: "POST" }],
  ["/agents/stop", { action: "stop-agent", method: "POST" }],
  ["/agents/pause", { action: "pause-agent", method: "POST" }],
  ["/agents/resume", { action: "resume-agent", method: "POST" }],
  ["/presence", { action: "presence", method: "GET" }],
  [canvasPath, { action: "canvas", method: "GET" }],
]);

function guarded(answer: Response, cache = "private, no-cache", cookie?: string | null): Response {
  const { status, statusText } = answer;
  const headers = new Headers(answer.headers);

  headers.set("Cache-Control", cache);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Referrer-Policy", "same-origin");

  if (cookie) {
    headers.set("Set-Cookie", cookie);
  }

  return new Response(answer.body, { status, statusText, headers });
}

const ownerActions: ReadonlyMap<string, OwnerAction> = new Map([
  ["/owner", "people"],
  ["/owner/marks", "marks"],
  ["/owner/remove", "remove"],
  ["/owner/restore", "restore"],
  ["/owner/hide", "hide"],
  ["/owner/show", "show"],
]);

const asks = { people: "remove", marks: "mark" } as const;

async function ownerAnswer(
  request: Request,
  env: Env,
  tester: Tester,
  isOwn: boolean,
): Promise<Response> {
  const { origin, pathname, searchParams } = new URL(request.url);
  const action = ownerActions.get(pathname);

  if (action === undefined) {
    return deny(404);
  }

  if ((action === "people" || action === "marks") && request.method === "GET") {
    return askAsOwner(env, tester, action, searchParams.get(asks[action]) ?? "");
  }

  if (request.method !== "POST" || action === "people" || action === "marks") {
    return deny(405);
  }

  if (!isOwn) {
    return deny(403);
  }

  const isMark = action === "hide" || action === "show";
  const target = new URLSearchParams(await request.text()).get(isMark ? "mark" : "writer") ?? "";
  const answer = await askAsOwner(env, tester, action, target);

  if (answer.status === 503) {
    return answer;
  }

  return answer.ok
    ? Response.redirect(`${origin}/owner${isMark ? "/marks" : ""}`, 303)
    : deny(answer.status);
}

async function readAtMost({ body }: Request, most: number): Promise<string | undefined> {
  const parts: Array<Uint8Array> = [];
  let size = 0;

  for await (const part of body ?? []) {
    size += part.byteLength;

    if (size > most) {
      return undefined;
    }

    parts.push(part);
  }

  return Buffer.concat(parts).toString("utf8");
}

async function page(request: Request, env: Env, tester: Tester): Promise<Response> {
  const { pathname } = new URL(request.url);

  if (request.method !== "GET" && request.method !== "HEAD") {
    return deny(405);
  }

  if (pathname.startsWith("/sanguine/") || pathname.startsWith("/profile/")) {
    return deny(404);
  }

  const asset = await env.ASSETS.fetch(request);

  if (pathname !== "/" || request.method !== "GET") {
    return guarded(asset);
  }

  if (tester.until <= Date.now()) {
    return deny(403);
  }

  const visit = await askEntrance(env, "visit", tester, request);

  if (visit.status === 410) {
    return guarded(
      new Response("The owner has removed you from this drawing.", { status: 403 }),
      "no-store",
    );
  }

  if (visit.status === 403 || visit.status === 429) {
    const message =
      visit.status === 429
        ? "This account has reached its preview profile limit. Use an existing browser or wait for a profile to expire."
        : "This profile belongs to a different or expired sign-in. Try the original account first. To start over, remove only the __Host-sanguine-profile cookie. This can leave unsent work behind. Keep your site data.";

    return guarded(new Response(message, { status: visit.status }), "no-store");
  }

  return visit.ok
    ? guarded(asset, "no-store", visit.headers.get("Set-Cookie"))
    : deny(visit.status);
}

async function answer(request: Request, env: Env, config: Config): Promise<Response> {
  const { origin, pathname } = new URL(request.url);

  if (origin !== config.ORIGIN) {
    return deny(403);
  }

  const known = actions.get(pathname);
  const isUpgrade = request.headers.get("Upgrade")?.toLowerCase() === "websocket";
  const isOwn = request.headers.get("Origin") === config.ORIGIN;

  const asksForPass =
    known?.action === "pass" && request.method === known.method && !isUpgrade && isOwn;

  const signed = request.headers.get("Cf-Access-Jwt-Assertion");
  const verdict = await verify(signed, config, asksForPass);

  if (verdict.tag === "ended") {
    const { id } = verdict;

    return guarded(await askEntrance(env, "ended", { id, until: 0 }, request), "no-store");
  }

  if (verdict.tag !== "tester") {
    return deny(verdict.tag === "refused" ? 403 : 503);
  }

  if (verdict.isOwner && (pathname === "/owner" || pathname.startsWith("/owner/"))) {
    return guarded(await ownerAnswer(request, env, verdict.tester, isOwn), "no-store");
  }

  if (pathname === "/mcp") {
    return guarded(await agentAnswer(request, env, verdict.tester), "no-store");
  }

  if (known === undefined) {
    return page(request, env, verdict.tester);
  }

  if (request.method !== known.method || isUpgrade !== (known.method === "GET")) {
    return deny(405);
  }

  if (!isOwn) {
    return deny(403);
  }

  const given = await askEntrance(env, known.action, verdict.tester, request);

  if (asksForPass && given.ok && verdict.tester.until <= Date.now()) {
    return guarded(deny(401), "no-store");
  }

  return given.status === 101 ? given : guarded(given, "no-store");
}

async function agentAnswer(request: Request, env: Env, tester: Tester): Promise<Response> {
  if (request.method !== "POST") {
    return deny(405);
  }

  if (request.headers.has("Origin")) {
    return deny(403);
  }

  if (!/^application\/json\b/iu.test(request.headers.get("Content-Type") ?? "")) {
    return deny(415);
  }

  const body = await readAtMost(request, ownAgents.messageBytes);

  return body === undefined
    ? deny(413)
    : askEntrance(env, "mcp", tester, new Request(request.url, { method: "POST", body }));
}

/** Serves nothing, not even a file, before Cloudflare Access has named an approved tester. */
export default {
  fetch: async (request: Request, env: Env): Promise<Response> => {
    const config = readConfig(env);

    return config === undefined
      ? deny(503, "This canvas is closed for now. Your strokes are safe. Try again later.")
      : answer(request, env, config);
  },
};
