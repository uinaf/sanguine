import { test } from "vite-plus/test";

import { expectCaught } from "./planted.ts";

test.for([
  ["refusal_leaves_early", "output.answers", 3],
  ["confirmed_too_early", "confirmed", 2],
  ["forget_keeps_decided", "decided", 3],
  ["drop_keeps_group", "output.answers", 3],
  ["drop_not_remembered", "decided.clients", 3],
  ["late_head_accepted", "output", 3],
  ["empty_decide_released", "the core stopped", 1],
  ["limits_not_loaded", "output.fault", 4],
  ["unknown_part_ignored", "output.fault", 1],
  ["unknown_field_copied", "unknown", 3],
  ["entry_not_checked", "output.fault", 4],
  ["half_a_load", "head", 4],
  ["bad_entry_first", "output.fault", 4],
  ["preview_settles", "clients", 2],
  ["preview_stacks", "shown", 3],
  ["empty_load_keeps_preview", "shown", 3],
  ["read_ends_preview", "shown", 2],
  ["interrupted_read_goes_on", "output.fault", 4],
  ["page_repeats_object", "objects", 3],
] as const)("catches %s", { timeout: 120_000 }, ([wrong, where, longest]) => {
  expectCaught(wrong, where, longest);
});
