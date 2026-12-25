import type { Operation, Permission } from "../src/access.ts";

type Row = {
  readonly what: string;
  readonly needs: ReadonlyArray<Permission>;
  readonly operation: Operation;
  readonly isForPeople?: true;
};

const all: ReadonlyArray<Permission> = ["view"];

const more: ReadonlyArray<Permission> = [
  ...(["comment", "suggest", "edit"] as const),
  ...(["approve", "export", "admin"] as const),
];

/**
 * What each permission is for, by row number. Another agent wrote it from the product decisions, the
 * rules and the issues, before it saw any code. It comes before the code: when the two differ, the
 * code is wrong. The lead decided these rows, where the sources say nothing:
 * - 1: nobody connects without `view`, because there is no such pass.
 * - 15: any permission above `view` starts a run.
 * - 16: everybody stops their own runs, and others need `edit` or `admin`.
 * - 19: `edit` is enough too. So an agent with `edit` for a person with `suggest` can suggest.
 * - 35: while the pass counts. After its end, the answer comes with the next pass, and a person who
 *   was removed hears it before the connection closes (S5).
 */
export const table: Readonly<Record<number, Row>> = {
  1: { what: "connect or reconnect", needs: all, operation: "join" },
  2: { what: "load and follow the canvas", needs: all, operation: "read" },
  3: { what: "render a picture", needs: all, operation: "read" },
  4: { what: "see live drags and typing of others", needs: all, operation: "see_drags" },
  5: { what: "read comments, suggestions and approvals", needs: all, operation: "read" },
  6: { what: "read history and named versions", needs: all, operation: "read_history" },
  7: { what: "read the files of an artifact", needs: all, operation: "read_files" },
  8: { what: "send an own drag", needs: ["edit"], operation: "drag" },
  9: { what: "take or renew a hold", needs: ["edit"], operation: "hold", isForPeople: true },
  10: { what: "save an edit", needs: ["edit"], operation: "edit" },
  11: { what: "save an edit of shared text", needs: ["edit"], operation: "edit" },
  12: { what: "save an artifact", needs: ["edit"], operation: "save_artifact" },
  13: { what: "show another revision", needs: ["edit"], operation: "edit" },
  15: { what: "start a run", needs: more, operation: "start_run" },
  16: { what: "stop a run of others", needs: ["edit", "admin"], operation: { stopRunOf: "bo" } },
  17: { what: "undo a run", needs: ["edit"], operation: "undo_run" },
  18: { what: "leave a comment", needs: ["comment"], operation: "comment" },
  19: { what: "leave a suggestion", needs: ["suggest", "edit"], operation: "suggest" },
  20: { what: "accept or approve", needs: ["approve"], operation: "approve" },
  21: { what: "decline a suggestion", needs: ["approve"], operation: "decline" },
  22: { what: "name a version", needs: ["edit"], operation: "name_version" },
  23: { what: "delete a named version", needs: ["admin"], operation: "delete_version" },
  25: { what: "export a canvas", needs: ["export"], operation: "export" },
  26: { what: "export an artifact", needs: ["export"], operation: "export" },
  27: { what: "publish an artifact", needs: ["export"], operation: "export" },
  28: { what: "take back a page", needs: ["export", "admin"], operation: "unpublish" },
  30: { what: "import an artifact", needs: ["edit"], operation: "save_artifact" },
  31: { what: "remove a person", needs: ["admin"], operation: "manage_people" },
  32: { what: "change what a person may do", needs: ["admin"], operation: "manage_people" },
  33: { what: "require approval", needs: ["admin"], operation: "change_settings" },
  35: { what: "ask about own sent edits", needs: all, operation: "ask_own_edits" },
};

/** The rows of the table that no permission decides here. */
export const notHere: Readonly<Record<number, string>> = {
  14: "an agent's edit on a canvas that requires approval waits, and #68 builds that",
  24: "a restore is a step of the operator, without a pass",
  29: "an import of a canvas is a step of the operator, without a pass",
  34: "a team's own action names its permission itself",
};
