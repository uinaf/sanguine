import { test } from "vite-plus/test";

import { expectCaught } from "./planted.ts";

test.for([
  ["one_value", "kind.value", 3],
  ["resend_saved_twice", "output.toStore", 2],
  ["digest_ignored", "output.answers", 2],
  ["highest_number_only", "output.answers", 2],
  ["forgotten_is_refused", "output.answers", 2],
  ["floor_not_capped", "output.answers", 2],
  ["reused_raises_floor", "floor", 2],
  ["deleted_id_returns", "shown", 2],
  ["shared_between_cores", "output", 6],
  ["half_an_edit", "decided.objects", 2],
  ["same_value_skipped", "writer", 3],
  ["replaced_from_start", "replaced", 2],
  ["nothing_removes_field", "fields", 2],
  ["javascript_order", "id", 2],
  ["characters_not_bytes", "output.toStore", 2],
  ["unknown_kept", "output.toStore", 2],
] as const)("catches %s", { timeout: 120_000 }, ([wrong, where, longest]) => {
  expectCaught(wrong, where, longest);
});

test.for([
  ["entry_limit_off_by_one", "output.toStore", 2],
  ["size_before_changes", "reason", 3],
  ["full_object_stays", "output", 3],
] as const)("catches %s at the size limits", { timeout: 120_000 }, ([wrong, where, longest]) => {
  expectCaught(wrong, where, longest, 0);
});
