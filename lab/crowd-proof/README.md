# Check a crowd capture offline

Run `node lab/crowd-proof/main.ts < capture.json` after setup. The command reads one
[capture](evidence.ts) and prints the counts and findings as JSON. Run
`pnpm exec vp test run --dir lab/crowd-proof` for the controls and
`node lab/crowd-proof/scale.ts` for the [full schedule](https://github.com/uinaf/sanguine/issues/613).
The schedule uses synthetic timestamps and single-card moves. It measures no throughput.

## What to record

Use one history and fresh clients. Start after setup and all agent runs have
started. Record the top-level cards, points and human writers independently
at `after`. The checker trusts that baseline and the active runs. End before
any restore, run change or edit other than point moves.

- Freeze the schedule before the run. Keep unissued slots and omit their
  `invokedUs`. Record actual invocations separately from `dueUs`. Use the
  caller's author ID and the [ordered move intent](observe.ts), including both
  coordinates. Give an explicit resubmission its own slot and `retryOf`.
  Retransmissions stay with the original call.
- Use one monotonic microsecond clock. Number events from 1 in observation
  order. Preserve the original frames as lowercase hex. Give each connection
  a fresh name. For inside calls, record the encoded request and answer at
  the room boundary and a `return` in place of a wire `receipt`. Link each
  delivery to its answer sequence. Record one final SDK result per invocation.
  Use `local` for a refusal before sending.
- Record confirmed applications, excluding previews. Include each caller's
  own saves. List continuous observers with their starting snapshot position
  in `observers` to require every entry through the reopened head. Other
  observers are checked for order and exact bytes on the positions recorded.
- Seal the event count independently. Read every entry and edit index row in
  `(after, head]` after reopening. Keep duplicates. Use `null` for an unknown
  head or an unsealed event stream.

## Read the result

Exit `20` means a contradiction, even if other evidence is missing. Exit `2`
means the evidence is incomplete, ambiguous or outside the supported cases.
Discard timing results for both. Exit `1` means at least one slot missed its
deadline. Exit `0` means all slots passed. Count from the scheduled instant
through the first matching saved delivery, inclusive of 250 ms. An SDK save
from an applied entry can still miss that deadline. The timed five are also
in the people totals. Keep inside and network counts separate.
