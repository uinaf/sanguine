import type { Seen } from "./breaks.ts";

type Blind = readonly [Exclude<Seen, "caught">, string];

const all = (names: ReadonlyArray<string>, blind: Blind): Record<string, Blind> =>
  Object.fromEntries(names.map((name) => [name, blind]));

/** Deliberate breaks that another check must catch, and why this one does not. */
export const blind: Readonly<Record<string, Blind>> = {
  "a-new-client-id-is-not-stored": [
    "another promise",
    "a page that comes back gets a new id and loses its edits before one is saved twice",
  ],
  "an-old-connection-is-heard": ["stopped", "the page notices the gap and starts again"],

  "a-resend-gets-a-new-batch-id": ["stopped", "the head check of the journal keeps the promise"],
  "an-older-connection-goes-on": ["stopped", "the page ignores the older connection too"],
  "two-batches-are-open-at-once": [
    "stopped",
    "the core refuses the second batch, and the room ends",
  ],
  "read-before-claim": [
    "stopped",
    "in most stories nobody writes between the reading and the claim",
  ],
  ...all(
    ["one-failed-answer-is-refused", "a-large-group-is-refused-whole"],
    ["stopped", "the room gives up too early, but its refusal is true"],
  ),

  "a-new-client-uses-a-number-again": ["not seen", "no server forgets a client id"],
  "a-lost-claim-is-refused": ["not seen", "a server alone keeps its claim while it lives (#38)"],
  "no-fence-check": ["not seen", "the head check refuses the same batches"],
  "no-head-check": ["not seen", "the fence and the key of the table refuse the same batches"],
  "a-stored-batch-is-not-known-again": [
    "not seen",
    "the server steps down and finds the batch in the log",
  ],
  "a-refusal-overtakes-an-entry": ["not seen", "no story turned the order into a wrong picture"],
  "the-tab-keeps-a-lost-core": [
    "not seen",
    "the page takes no edits until its next message, and says so each time",
  ],
  "any-site-may-connect": ["not seen", "the simulator has no other sites"],
  ...all(
    ["no-history-check", "a-restore-hides-a-sent-edit", "a-shorter-history-never-shows"],
    ["not seen", "nothing restores a canvas yet (E11)"],
  ),
  ...all(
    ["an-edit-for-another-client-is-taken", "an-unknown-client-id-is-believed"],
    ["not seen", "it needs a page that lies"],
  ),
  ...all(
    ["a-reused-number-shows-as-refused", "a-reused-number-raises-the-floor"],
    ["not seen", "no page uses a number twice"],
  ),
  ...all(
    ["a-failed-end-counts-as-failed", "the-disk-may-be-late"],
    ["not seen", "it needs a disk that fails"],
  ),
  ...all(
    [
      ...["a-bad-entry-keeps-the-ones-before-it", "load-accepts-a-number-below-the-floor"],
      ...["load-accepts-a-settled-number", "load-accepts-an-older-position"],
      ...["load-accepts-any-format", "load-ignores-an-absent-writer"],
      ...["load-ignores-another-writer", "load-ignores-the-deleted-object"],
      ...["load-ignores-the-entry-limit", "load-ignores-the-replaced-value"],
    ],
    ["not seen", "the log of a story is never damaged"],
  ),
  ...all(
    [
      ...["an-entry-at-the-limit-is-refused", "an-object-at-the-limit-is-refused"],
      ...["the-entry-limit-hides-a-later-refusal", "the-replaced-value-has-no-size"],
      ...["a-later-field-loses-its-name", "a-page-is-too-large"],
    ],
    ["not seen", "no story comes near a limit"],
  ),
  ...all(
    ["an-unknown-kind-is-not-refused", "an-unknown-part-of-an-input-is-ignored"],
    ["not seen", "the page and the server have the same version"],
  ),
  ...all(
    [
      ...["a-repeat-does-not-raise-the-floor", "a-second-group-loses-the-floor"],
      ...["only-one-number-is-forgotten", "the-floor-rises-above-the-edit"],
    ],
    ["not seen", "it changes what the server remembers, and no answer to our page"],
  ),
  ...all(
    [
      ...["a-page-loses-a-number", "a-reading-changes-its-copy", "decided-has-the-preview"],
      ...["decided-lists-forgotten-numbers", "shown-has-the-open-group"],
    ],
    ["not seen", "neither loop asks the core for this"],
  ),
  "a-new-entry-has-an-unknown-field": [
    "not seen",
    "a page and the judge skip a field that they do not know, so nobody sees another canvas",
  ],
  "load-keeps-the-preview": ["not seen", "the page sets a new preview after each load"],
  "stored-accepts-an-older-head": ["not seen", "the room always names the right head"],
};
