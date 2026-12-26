import {
  array,
  check,
  type InferOutput,
  object,
  optional,
  picklist,
  pipe,
  safeParse,
  type SafeParseResult,
  strictObject,
  string,
  transform,
} from "valibot";

import { limits, seconds } from "./limits.ts";
import { inBoth, type Permission, permissions } from "./may.ts";
import { askPosition } from "./question.ts";
import {
  CannotSign,
  type NoToken,
  readToken,
  type Secrets,
  signToken,
  text,
  Times,
  whole,
} from "./token.ts";

export type Someone = { readonly id: string; readonly name: string };

export type Pass = {
  readonly canvas: string;
  readonly history: string;
  readonly person: Someone;
  /** Who acts for this person. Without it, the person acts. */
  readonly agent?: Someone;
  readonly can: ReadonlySet<Permission>;
  readonly position: number;
  readonly endsAt: number;
};

export type NoPass = NoToken | "other_canvas" | "other_history";

export type Read =
  | { readonly tag: "pass"; readonly pass: Pass }
  | { readonly tag: "refused"; readonly why: NoPass };

const Who = { sub: text(limits.idBytes), name: text(limits.nameBytes) };

const Can = pipe(
  array(picklist(permissions, `one of ${permissions.join(", ")}`)),
  check((can) => can.includes("view"), 'with "view", because nothing works without it'),
);

const Claims = object({
  canvas: text(limits.placeBytes),
  history: text(limits.placeBytes),
  ...Who,
  ...Times,
  act: optional(strictObject(Who)),
  scope: pipe(
    string(),
    transform((scope) => scope.split(" ")),
    Can,
  ),
  position: whole,
});

type Claims = InferOutput<typeof Claims>;

function passOf({ canvas, history, sub, name, act, scope, position, exp }: Claims): Pass {
  return {
    ...{ canvas, history, position, can: new Set(scope), endsAt: exp * 1000 },
    person: { id: sub, name },
    ...(act === undefined ? null : { agent: { id: act.sub, name: act.name } }),
  };
}

const kind = { typ: "sanguine-pass+jwt", claims: Claims, longest: seconds.longest };

type At = { readonly secrets: Secrets; readonly canvas: string; readonly now?: number };

/** Everything that a server can check before it opens the canvas (S14). */
export async function readPassOfAnyHistory(signed: string, at: At): Promise<Read> {
  const read = await readToken(kind, signed, at.secrets, at.now ?? Date.now());

  if (read.tag === "refused") {
    return read;
  }

  const pass = passOf(read.claims);

  if (pass.canvas !== at.canvas) {
    return { tag: "refused", why: "other_canvas" };
  }

  return { tag: "pass", pass };
}

/**
 * Checks everything that does not change while a connection is open. `may` checks the rest, again for
 * every operation. `why` is for the operator. A stranger only hears that a new pass is needed.
 */
export async function readPass(
  signed: string,
  at: At & { readonly history: string },
): Promise<Read> {
  const read = await readPassOfAnyHistory(signed, at);

  return read.tag === "pass" && read.pass.history !== at.history
    ? { tag: "refused", why: "other_history" }
    : read;
}

function endOf(iat: number, lasts: number): number {
  if (!Number.isInteger(lasts) || lasts < 1 || lasts > seconds.longest) {
    throw new CannotSign(`A pass lasts from 1 to ${seconds.longest} whole seconds, not ${lasts}.`);
  }

  return iat + lasts;
}

type Checked = SafeParseResult<typeof Can> | SafeParseResult<typeof Claims>;

function throwIfWrong({ success, issues }: Checked): void {
  if (!success) {
    const [{ path, message }] = issues;
    const where = path?.map(({ key }) => String(key)).join(".") ?? "can";

    throw new CannotSign(`This pass cannot be signed. "${where}" must be ${message}.`);
  }
}

async function sign(
  secrets: Secrets,
  { can, ...claims }: Omit<Claims, "scope"> & { can: ReadonlyArray<Permission> },
): Promise<string> {
  const payload = { ...claims, scope: permissions.filter((each) => can.includes(each)).join(" ") };

  throwIfWrong(safeParse(Can, can));
  throwIfWrong(safeParse(Claims, payload));

  return signToken(kind, payload, secrets);
}

export type PassOptions = {
  readonly secrets: Secrets;
  readonly canvas: string;
  readonly person: Someone;
  readonly can: ReadonlyArray<Permission>;
  /** 600 when it is missing, and 3600 at most. */
  readonly lastsSeconds?: number;
  readonly now?: number;
} & (
  | {
      /** Where the server of the canvas is, such as `https://canvas.example.com`. It is asked each time. */
      readonly url: string;
    }
  | {
      /** For a backend that asks the server by itself, again for each pass. */
      readonly history: string;
      /** The position of the canvas right now. What ends passes ends those with a lower one. */
      readonly position: number;
    }
);

/** Only for the backend of the team, which has checked who this is. */
export async function signPass(options: PassOptions): Promise<string> {
  const { secrets, canvas, person, can } = options;
  const { history, position } = "url" in options ? await askPosition(options) : options;
  const iat = Math.floor((options.now ?? Date.now()) / 1000);

  return sign(secrets, {
    ...{ canvas, history, position, can, sub: person.id, name: person.name },
    ...{ iat, exp: endOf(iat, options.lastsSeconds ?? seconds.usual) },
  });
}

export type AgentPassOptions = {
  readonly secrets: Secrets;
  /** A pass of the person for whom the agent works. It must not have ended. */
  readonly from: string;
  readonly agent: Someone;
  /** Everything that the person may do, when it is missing. */
  readonly can?: ReadonlyArray<Permission>;
  readonly lastsSeconds?: number;
  readonly now?: number;
};

/**
 * An agent never gets more than its person (S7): nothing that the person may not do, and no longer
 * than `from` lasts. It copies the position of `from`, so whatever ends that pass ends this one too.
 */
export async function signAgentPass(options: AgentPassOptions): Promise<string> {
  const { secrets, from, agent, can = permissions, now = Date.now() } = options;
  const read = await readToken(kind, from, secrets, now);

  throwIfWrong(safeParse(Can, can));

  if (read.tag === "refused") {
    throw new CannotSign(`The pass of the person is refused: ${read.why}.`);
  }

  const {
    canvas,
    history,
    position,
    person,
    agent: other,
    endsAt,
    can: theirs,
  } = passOf(read.claims);

  if (other !== undefined) {
    throw new CannotSign(
      `An agent works for a person, and this is the pass of the agent "${other.name}".`,
    );
  }

  const iat = Math.floor(now / 1000);
  const exp = Math.min(endOf(iat, options.lastsSeconds ?? seconds.usual), endsAt / 1000);

  return sign(secrets, {
    ...{ canvas, history, position, sub: person.id, name: person.name, iat, exp },
    act: { sub: agent.id, name: agent.name },
    can: inBoth(new Set(can), theirs),
  });
}
