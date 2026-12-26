import type { Secrets } from "@sanguine.build/access";
import { array, is, object, string, unknown } from "valibot";

import { openAccess, type TeamAccess } from "./access.ts";
import { type Ears, type Host, openHost } from "./host.ts";
import { Refusal } from "./refusal.ts";
import type { Place } from "./storage.ts";

export type TeamOptions = Place &
  Ears & {
    /** A pass signed with any of them is good, so a team can change its secret. */
    readonly access: { readonly secrets: Secrets };
  };

const WithAccess = object({ access: unknown() });
const WithSecrets = object({ access: object({ secrets: array(string()) }) });

function accessOf(options: TeamOptions): TeamAccess {
  const given: unknown = options;

  if (!is(WithAccess, given) || given.access === undefined) {
    throw new Refusal(
      'A server for a team needs the option "access", such as { secrets: [process.env.SANGUINE_SECRET] }. Without it, nobody could come in.',
    );
  }

  if (!is(WithSecrets, given)) {
    throw new Refusal(
      'The option "access" needs "secrets" as a list of strings, such as { secrets: [process.env.SANGUINE_SECRET] }.',
    );
  }

  try {
    return openAccess({ ...options.access, now: Date.now, report: options.report });
  } catch (cause) {
    throw new Refusal(Error.isError(cause) ? cause.message : String(cause), { cause });
  }
}

/**
 * The canvases of a server that a network reaches. What is wrong with `access` shows before the storage
 * opens. It only throws: whether the process ends is for the program that calls it.
 */
export async function openTeamHost(
  options: TeamOptions,
): Promise<{ readonly host: Host; readonly access: TeamAccess }> {
  const access = accessOf(options);

  return { host: await openHost({ ...options, passes: access.passes }), access };
}
