import type { CoreInputKind, CoreOutputKind } from "../gen/core.ts";
import { decoded, encoded } from "./messages.ts";

export { formatIn } from "./format.ts";

export { version } from "./version.ts";

export { type Grant, GrantSource } from "../gen/core.ts";

/** The same as `ask`, for a core that is not in this thread. */
export const askAway = async (
  core: { readonly version: string; readonly step: (input: Uint8Array) => Promise<Uint8Array> },
  kind: CoreInputKind,
): Promise<CoreOutputKind> => decoded(await core.step(encoded(core, kind)));

export { largestName } from "./name.ts";

export { describeFields } from "./define/translate.ts";
