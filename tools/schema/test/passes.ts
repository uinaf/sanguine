import type { Proposal } from "../../../packages/core/gen/core.ts";

/** A pass that allows everything. */
export const anyPass: Pick<Proposal, "can" | "passPosition"> = {
  can: {
    canView: true,
    canComment: true,
    canSuggest: true,
    canEdit: true,
    canApprove: true,
    canExport: true,
    canAdmin: true,
  },
  passPosition: Number.MAX_SAFE_INTEGER,
};
