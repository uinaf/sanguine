/**
 * `no check`: a story does what the break needs, something changes, and the judge says nothing.
 * `no input`: no story does what it needs. `no effect`: our loops never ask for what it changes,
 * so a run cannot show it. It breaks the contract of one part, and the tests of that part see it.
 */
export type Why = "no check" | "no input" | "no effect";

type Blind =
  | readonly [seen: "not seen" | "case missing", why: Why, because: string]
  | readonly [seen: "stopped" | "another promise", because: string];

const all = (names: ReadonlyArray<string>, blind: Blind): Record<string, Blind> =>
  Object.fromEntries(names.map((name) => [name, blind]));

/** Deliberate breaks that another check must catch, and why this one does not. */
export const blind: Readonly<Record<string, Blind>> = {
  ...all(
    [
      ...["a-save-has-no-name-in-the-journal", "the-door-takes-a-moment-to-send"],
      ...["a-room-outlives-a-save-that-lost-the-claim", "the-door-of-an-ended-room-is-open"],
      ...["a-closed-server-opens-a-door", "a-room-that-ended-while-it-opened-has-a-door"],
      ...["a-save-without-a-name-goes-into-the-canvas", "a-canvas-kept-closed-has-a-door"],
    ],
    ["not seen", "no input", "no story saves an artifact"],
  ),
  "a-record-is-free-before-the-last-write": [
    "not seen",
    "no input",
    "no page of a story opens a canvas twice",
  ],
  "a-lost-change-is-not-reported": [
    "not seen",
    "no input",
    "a tab of a story ends with its page, so nobody listens later",
  ],
  "the-core-is-looked-up-by-its-name": [
    "not seen",
    "no input",
    "a story gives the core to the page, and never looks for its address",
  ],
  "a-new-client-id-is-not-stored": [
    "another promise",
    "a page that comes back gets a new id and gives up on its edits before one is stored twice",
  ],
  "a-loaded-number-has-another-position": [
    "another promise",
    "the answer names an entry of the log that holds another edit",
  ],
  "an-entry-loses-its-run": [
    "another promise",
    "the judge compares whole authors, so it sees a wrong entry and a wrong canvas",
  ],
  "read-before-claim": [
    "another promise",
    "the room refuses a good edit. Nothing is lost, because its next commit hears a conflict",
  ],
  "each-batch-starts-at-1": [
    "another promise",
    "the key of the table refuses the second batch, so good edits are refused and none is lost",
  ],
  "a-full-device-holds-back-a-save": [
    "another promise",
    "the page starts again for ever while the device is full, so it is never live",
  ],
  "an-answer-holds-an-older-one": [
    "stopped",
    "the bytes of an older answer come along, and no page can read what its core says then",
  ],
  "a-lost-move-is-not-announced": [
    "another promise",
    "the person still looks at the picture from before, and that shows first",
  ],
  "a-refused-size-stays": [
    "stopped",
    "the size of a card falls below zero, and there the core stops",
  ],
  "an-older-connection-goes-on": [
    "stopped",
    "the judge sees the forbidden message (E7). The page ignores it, so no promise breaks",
  ],
  "a-resend-gets-a-new-batch-id": [
    "stopped",
    "the judge sees the forbidden batch (J1). The journal compares the head and stores nothing twice",
  ],
  "two-batches-are-open-at-once": [
    "another promise",
    "the core refuses a second batch, the room stops, and an edit is refused too early",
  ],
  ...all(
    ["a-trap-holds-back-nobody", "a-new-room-forgets-the-minute", "a-trapped-edit-hears-nothing"],
    [
      "another promise",
      "a later edit is refused before the one that trapped has its end, and the judge sees only that",
    ],
  ),
  "a-commit-moves-other-canvases": [
    "another promise",
    "the other log seems to have a gap, so its room does not open and no page there is live",
  ],

  "only-the-first-entry-of-a-group-has-its-time": [
    "case missing",
    "no check",
    "the room holds every group with two entries, so none is ever too large for the journal",
  ],
  "a-stored-batch-is-not-known-again": [
    "case missing",
    "no check",
    "a resend hears a conflict. The room steps down and finds the batch in the log",
  ],
  "no-head-check": [
    "case missing",
    "no check",
    "the key of the table refuses the same batches, so a conflict becomes an unknown answer",
  ],
  "a-new-entry-has-an-unknown-field": [
    "not seen",
    "no check",
    "a reader skips a field that it does not know, so nobody sees another canvas",
  ],

  "a-repeat-does-not-raise-the-floor": [
    "not seen",
    "no check",
    "the server forgets an answer later than it may, and the answer that it still gives is true",
  ],

  "every-client-waits-the-same-time": [
    "not seen",
    "no check",
    "each page alone is right (E8). packages/client/test/client.test.ts compares two of them",
  ],
  "a-closed-tab-tries-for-ever": [
    "not seen",
    "no check",
    "the closed tab only opens more cores, and no promise is about that",
  ],
  ...all(
    ["a-lost-edit-waits-for-tcp", "a-ping-has-no-answer"],
    [
      "not seen",
      "no check",
      "a story loses no packets, so an edit is only late, and no judge times it",
    ],
  ),
  "pings-pile-up": [
    "not seen",
    "no check",
    "it only costs messages. packages/client/test/server.test.ts counts them",
  ],
  "an-answer-must-come-before-the-log": [
    "not seen",
    "no check",
    "the page only connects again sooner, and no story has a log that takes 10 s to arrive",
  ],

  ...all(
    ["an-own-saved-card-disappears"],
    [
      ...(["not seen", "no input"] as const),
      "it needs a number that was used twice, a lost message and a full device at one moment",
    ],
  ),
  ...all(
    ["a-late-unpacked-message-counts"],
    ["not seen", "no input", "no server compresses a message yet, so none takes time to open"],
  ),
  ...all(
    [
      ...["a-cut-stream-is-whole", "a-large-message-loses-its-end"],
      "a-stream-holds-more-than-it-says",
    ],
    ["not seen", "no input", "no server compresses a message yet"],
  ),
  ...all(
    ["a-move-is-kept-before-the-write-ends", "a-full-disk-is-not-noticed"],
    ["not seen", "no input", "the IndexedDB of a story never fails while a write ends"],
  ),
  ...all(
    ["a-long-log-is-one-message", "a-log-loads-in-large-pieces"],
    ["not seen", "no input", "no story has a log of more than 64 KiB"],
  ),
  ...all(
    ["a-silent-storage-is-waited-for"],
    ["not seen", "no input", "the IndexedDB of a story always answers"],
  ),
  ...all(
    ["a-reader-stops-the-server", "a-write-waits-for-a-busy-file"],
    ["not seen", "no input", "no other program locks the file of a story"],
  ),
  ...all(
    [
      ...["each-reader-gets-a-copy-of-a-drag", "every-drag-goes-out", "an-older-drag-wins"],
      ...["one-client-fills-a-round", "a-room-without-a-drag-wakes-up"],
      ...["a-drag-comes-after-its-drop", "an-object-waits-for-ever", "one-client-fills-the-room"],
      ...["a-drop-hides-the-end-of-a-drag", "an-end-comes-before-its-drop"],
      ...["a-page-that-left-still-drags", "an-unseen-drag-has-an-end"],
      ...["one-client-moves-every-object", "dropped-objects-make-no-room"],
      ...["small-drags-cost-nothing", "all-ends-go-out-at-once", "a-drag-for-nobody-has-an-end"],
      ...["a-failed-round-stops-all-drags", "an-edit-takes-out-one-place"],
    ],
    ["not seen", "no input", "no page sends a drag yet (#89)"],
  ),
  "each-reader-has-its-own-encoding": [
    "not seen",
    "no effect",
    "every reader gets the same entries, and nobody asks how often they are encoded",
  ],
  ...all(
    ["a-paused-client-hangs-up"],
    ["not seen", "no check", "the page connects again without need, and still sends nothing"],
  ),
  ...all(
    ["a-page-hides-the-pause-of-a-closed-tab"],
    ["not seen", "no check", "only a text is missing. packages/client/test/page.test.ts reads it"],
  ),
  ...all(
    ["a-new-client-uses-a-number-again"],
    ["not seen", "no input", "a page gets a second client id only when a server forgot the first"],
  ),
  ...all(
    [
      ...["no-history-check", "a-restore-hides-a-sent-edit", "a-shorter-history-never-shows"],
      ...["a-lost-card-stays-after-a-restore", "a-restore-calls-a-saved-edit-refused"],
      "work-from-before-a-restore-looks-new",
    ],
    ["not seen", "no input", "nothing restores a canvas yet (E11)"],
  ),
  ...all(
    [
      ...["an-edit-for-another-client-is-taken", "an-unknown-client-id-is-believed"],
      ...["the-floor-rises-above-the-edit"],
    ],
    ["not seen", "no input", "it needs a page that lies"],
  ),
  ...all(
    [
      ...["a-reused-number-raises-the-floor", "only-one-number-is-forgotten"],
      "a-second-group-loses-the-floor",
    ],
    [
      ...(["not seen", "no input"] as const),
      "no device goes back behind the floor of its client in the group that shows it",
    ],
  ),
  ...all(
    ["a-failed-end-counts-as-failed"],
    ["not seen", "no input", "no disk fails while SQLite ends a transaction"],
  ),
  ...all(
    ["the-disk-may-be-late", "a-database-without-a-journal-is-used", "no-disk-flush"],
    ["not seen", "no input", "the lab always opens SQLite with the right setting"],
  ),
  ...all(
    ["the-lab-stops-syncing"],
    ["not seen", "no input", "a story kills processes, and never cuts the power of a computer"],
  ),
  ...all(
    ["an-entry-replaces-the-one-at-its-position", "an-entry-is-skipped-at-a-taken-position"],
    ["not seen", "no input", "the log of a story is never damaged, so the next position is free"],
  ),
  ...all(
    ["the-lock-comes-too-late", "the-head-moves-in-a-second-transaction"],
    ["not seen", "no input", "a story lets each commit end before anything else happens"],
  ),
  ...all(
    [
      ...["a-bad-entry-keeps-the-ones-before-it", "a-gap-in-the-log-is-not-seen"],
      "a-log-without-its-end-looks-whole",
      ...["load-accepts-a-number-below-the-floor", "load-accepts-a-settled-number"],
      ...["load-accepts-any-format", "load-ignores-an-absent-writer"],
      ...["load-ignores-another-writer", "load-ignores-the-deleted-object"],
      ...["load-ignores-the-entry-limit", "load-ignores-the-replaced-value"],
      ...["a-log-without-its-beginning-opens-empty", "a-refused-log-is-served"],
      ...["load-compares-only-the-ids", "load-ignores-an-unused-writer"],
      ...["load-ignores-the-list-of-writers", "load-ignores-the-writers-of-a-deleted-object"],
      "a-refused-entry-is-passed-over",
    ],
    ["not seen", "no input", "the log of a story is never damaged"],
  ),
  ...all(
    [
      ...["a-later-field-loses-its-name", "a-page-is-too-large", "a-page-loses-a-number"],
      ...["a-row-has-no-room-for-its-entry", "an-entry-at-the-limit-is-refused"],
      ...["an-object-at-the-limit-is-refused", "the-entry-limit-hides-a-later-refusal"],
      ...["the-replaced-value-has-no-size", "a-field-after-the-64th-is-not-found"],
      ...["a-new-name-counts-characters", "an-added-name-counts-characters"],
      ...["a-page-has-too-many-clients", "a-page-has-too-many-deleted-ids"],
      ...["a-preview-stops-after-1000-edits", "a-view-stops-after-1000-clients"],
      ...["a-view-stops-after-1000-objects", "the-client-after-a-long-one-loses-its-numbers"],
      ...["a-client-passes-over-a-large-message", "blood-reads-a-large-message"],
      ...["the-largest-bytes-lose-their-last-one", "a-long-log-is-cut"],
      ...["a-late-object-has-another-id", "a-page-has-too-many-saved-edits"],
      ...["the-longest-bytes-count-one-less", "a-group-has-1-item-too-many"],
      ...["an-edit-is-not-counted-as-an-item", "a-long-name-makes-a-group-too-large"],
      ...["the-room-does-not-count-bytes", "only-the-first-part-of-a-log-is-loaded"],
      ...["a-group-is-as-large-as-one-message", "the-fields-of-a-new-object-do-not-count"],
      ...["each-part-of-a-log-starts-at-0", "a-large-message-is-read"],
      ...["a-page-goes-on-with-the-last-list", "every-page-has-the-writers-of-the-first"],
      ...["a-page-repeats-the-last-deleted-id", "writers-count-in-the-size"],
      ...["a-text-at-the-limit-has-no-limit", "a-refused-field-still-counts"],
    ],
    ["not seen", "no input", "no story comes near a limit, and every copy fits on one page"],
  ),
  ...all(
    [
      ...["an-unknown-kind-is-not-refused", "an-unknown-part-of-an-input-is-ignored"],
      "a-newer-message-ends-the-connection",
    ],
    ["not seen", "no input", "the page and the server have the same version"],
  ),

  ...all(
    [
      ...["a-client-passes-over-a-damaged-message", "blood-reads-a-field-twice"],
      "a-cut-message-is-read",
    ],
    ["not seen", "no input", "the network loses messages, but never changes one"],
  ),
  ...all(
    ["an-older-time-is-refused"],
    ["not seen", "no input", "the room never stores an older time"],
  ),
  ...all(
    ["an-older-log-is-not-explained"],
    ["not seen", "no input", "every log of a story has the newest format"],
  ),
  ...all(
    ["nobody-counts-as-the-author"],
    ["not seen", "no input", "the only field that a story adds to a card stops the core"],
  ),
  ...all(
    [
      ...["the-same-value-keeps-the-old-writer", "another-writer-is-no-change"],
      ...["another-run-is-no-change", "another-person-is-no-change"],
    ],
    ["not seen", "no input", "each edit sets its own value, so that the judge can tell them apart"],
  ),

  ...all(
    ["a-conflict-is-refused", "a-conflict-is-tried-for-ever"],
    ["not seen", "no input", "a room hears this only when a second server lives (#38)"],
  ),
  ...all(
    ["a-client-that-is-1-ahead-comes-in"],
    ["not seen", "no input", "no page is ahead of a server that has the whole log (#38)"],
  ),
  ...all(
    ["a-broken-connection-stays-open", "a-broken-connection-stops-the-room"],
    ["not seen", "no input", "no connection fails while it takes a message"],
  ),
  ...all(
    ["the-room-stops-after-ten-timeouts", "the-room-stops-after-25-unknown-answers"],
    ["not seen", "no input", "the journal is silent for six attempts at most"],
  ),
  ...all(
    ["only-the-newest-entry-is-asked"],
    ["not seen", "no input", "it needs a stored edit that traps after others were stored"],
  ),

  ...all(
    ["a-lost-answer-is-not-noticed", "an-answer-saves-the-edits-before-it"],
    [
      "not seen",
      "no input",
      "no page hears an answer while an earlier edit still waits for its own",
    ],
  ),
  ...all(
    ["an-older-own-move-is-on-top"],
    [
      "not seen",
      "no input",
      "it needs a newer move that is stored first, while the log loads again",
    ],
  ),
  ...all(
    ["a-new-client-id-is-not-on-the-device"],
    ["not seen", "no input", "it needs a full device when a page with edits gets a new client id"],
  ),
  ...all(
    ["a-page-mistake-ends-the-connection"],
    ["not seen", "no input", "the page of a story makes no mistake"],
  ),
  ...all(
    ["a-tab-that-reloads-loses-its-questions"],
    ["not seen", "no input", "each person has one tab, so no other one looks while it loads again"],
  ),
  ...all(
    ["one-closed-tab-holds-back-another"],
    [
      "not seen",
      "no check",
      "one story has two such tabs, and nothing that its pages show differs",
    ],
  ),
  ...all(
    ["a-tab-stays-with-an-ended-room"],
    ["not seen", "no check", "the server ends the connection itself after it asks for a new one"],
  ),
  ...all(
    ["a-new-connection-looks-like-its-old-one"],
    ["not seen", "no check", "the page connects again and gets in a little later"],
  ),
  ...all(
    ["a-room-that-does-not-open-says-nothing", "a-client-that-cannot-join-waits"],
    ["not seen", "no check", "the page gives up on a silent server by itself, and comes back"],
  ),
  ...all(
    ["a-late-takeover-does-not-read-again"],
    ["not seen", "no check", "only the wrong refusal of a closed tab needs it, and none had one"],
  ),
  ...all(
    ["edits-of-someone-who-left-are-lost"],
    ["not seen", "no check", "the page sends the edit again on its next connection"],
  ),
  ...all(
    ["the-answer-goes-to-the-connection-before"],
    ["not seen", "no check", "the page connects again, and the room answers from its log"],
  ),
  ...all(
    ["an-edit-waits-once-for-each-connection"],
    ["not seen", "no check", "the core knows an edit that comes twice, and only memory is lost"],
  ),
  ...all(
    ["a-kept-edit-overtakes-a-held-one"],
    ["not seen", "no input", "no page connects again while the room holds one of its edits back"],
  ),
  ...all(
    ["a-refusal-waits-once-for-each-question"],
    ["not seen", "no input", "no page asks for a refusal again while the first answer waits"],
  ),
  ...all(
    [
      ...["a-place-has-no-end", "a-room-keeps-everything-that-comes"],
      ...["an-answered-edit-still-takes-room", "an-edit-overtakes-one-that-did-not-fit"],
      ...["one-client-takes-all-the-room", "too-much-ends-the-connection-at-once"],
    ],
    ["not seen", "no input", "no story has 32 KiB of edits that wait"],
  ),
  ...all(
    ["the-room-does-not-wait-to-the-end"],
    ["not seen", "no check", "the room sends the same batch again, and the journal knows it"],
  ),
  ...all(
    ["a-room-that-ended-waits-on", "a-stopped-room-waits-for-an-answer"],
    ["not seen", "no check", "the ended room sleeps to the end of its wait and then saves nothing"],
  ),
  ...all(
    ["the-room-waits-longer-and-longer"],
    ["not seen", "no check", "the edit is saved later, and still in time"],
  ),
  ...all(
    ["the-minute-after-a-trap-has-10-seconds"],
    ["not seen", "no check", "the room answers sooner than it may, and each answer is true"],
  ),
  ...all(
    ["a-trap-holds-back-everybody"],
    ["not seen", "no check", "the page connects again, and hears its answer after the minute"],
  ),
  ...all(
    [
      ...["every-number-that-trapped-is-kept", "every-paused-client-is-kept"],
      ...["every-suspect-is-kept", "an-old-minute-ends-a-new-one"],
    ],
    ["not seen", "no input", "no story has 1,000 edits that trap"],
  ),
  ...all(
    ["a-connection-that-dropped-stays-open"],
    [
      "not seen",
      "no check",
      "the page hangs up by itself after 10 s, and then its edits are saved",
    ],
  ),
  ...all(
    [
      ...["a-damaged-edit-is-stored", "an-unreadable-edit-stops-the-room"],
      ...["a-new-edit-overtakes-a-held-one", "later-edits-overtake-a-held-one"],
      ...["a-held-edit-hangs-up", "a-held-edit-counts-forever", "three-tabs-close-a-canvas"],
      ...["three-agents-close-a-canvas", "an-entry-with-another-run-is-stored"],
      ...["an-entry-for-another-person-is-stored", "an-entry-with-another-time-is-stored"],
      ...["a-broken-server-goes-on", "a-closed-canvas-opens-again"],
      ...[
        "a-saved-edit-still-counts",
        "a-refused-edit-still-counts",
        "an-edit-overtakes-one-with-a-wrong-answer",
      ],
      ...["a-page-hears-the-answer-of-another", "each-try-starts-a-timer"],
      ...["a-timer-outlives-a-closed-canvas", "another-format-is-stored"],
    ],
    ["not seen", "no input", "no story has a server that damages an edit"],
  ),
  ...all(
    ["a-second-trap-does-not-count"],
    ["not seen", "no input", "in that minute, the room decides no other edit of the client"],
  ),
  ...all(
    ["the-minute-after-a-trap-outlives-the-server"],
    ["not seen", "no check", "a server that closed only keeps a timer, and answers nobody"],
  ),
  ...all(
    ["edits-that-trapped-together-meet-again", "the-last-edit-of-a-trapped-group-is-no-suspect"],
    ["not seen", "no check", "the room stops more often, and each edit gets its true answer"],
  ),
  "a-slow-answer-comes-too-late": [
    "another promise",
    "the room ignores an answer that came in time, and welcomes a page to the canvas before it",
  ],

  "a-read-has-no-order": [
    "not seen",
    "no effect",
    "SQLite reads a table by its key, so the entries come in order anyway",
  ],
  ...all(
    ["a-renewal-holds-a-canvas-without-an-owner", "a-renewal-creates-the-canvas"],
    ["not seen", "no effect", "a room asks only about a canvas that it has claimed"],
  ),
  ...all(["a-renewal-forgets-the-history"], ["not seen", "no input", "no story restores a canvas"]),
  ...all(
    ["a-renewal-without-an-answer-holds"],
    ["not seen", "no input", "a planted failure ends the question before it reaches SQLite"],
  ),
  ...all(
    [
      ...["a-search-looks-only-at-the-bytes", "a-search-looks-only-at-the-position"],
      ...["a-search-finds-edits-of-other-canvases", "a-search-forgets-a-restore"],
      ...[
        "a-search-sees-two-moments",
        "a-search-in-an-unclaimed-canvas-says-no",
        "the-index-comes-after-the-transaction",
      ],
      ...["an-edit-goes-in-without-its-bytes", "an-edit-is-stored-a-second-time"],
      ...["a-conflict-leaves-its-edits", "a-search-without-an-answer-says-no"],
      ...["a-search-checks-the-history-too-early", "a-failed-search-keeps-its-transaction"],
      ...["a-lonely-edit-is-not-found", "an-edit-is-stored-twice-in-one-batch"],
      ...["a-search-finds-edits-of-other-logs", "an-old-save-is-forgotten"],
      "an-edit-made-at-0-has-no-name",
      ...["a-refused-batch-keeps-its-entries", "an-edit-without-its-entry-is-not-found"],
      ...["an-edit-asked-twice-is-answered-once", "a-search-waits-for-a-writer"],
    ],
    ["not seen", "no effect", "no room gives the journal an edit to find yet (#39)"],
  ),
  ...all(
    ["an-unclaimed-canvas-reads-as-empty", "a-read-beyond-the-head-is-an-error"],
    ["not seen", "no effect", "a room claims before it reads (O1), and reads from the beginning"],
  ),
  ...all(
    [
      ...["all-logs-of-a-canvas-share-a-head", "all-logs-of-a-canvas-share-a-last-batch"],
      ...["a-claim-names-the-head-of-an-artifact", "an-old-owner-writes-to-an-artifact"],
      ...[
        "an-artifact-takes-a-batch-from-before-a-restore",
        "a-missing-log-is-empty-in-every-history",
      ],
    ],
    ["not seen", "no effect", "a room has only the log of its canvas yet (#80)"],
  ),
  ...all(
    [
      ...["a-room-opens-with-the-first-part", "a-part-of-a-log-names-its-own-end"],
      "a-long-log-stops-the-other-canvases",
      "a-full-part-takes-one-more-entry",
    ],
    ["not seen", "no input", "no story has a log that is longer than one part"],
  ),
  ...all(
    [
      ...["a-room-reads-without-its-fence", "a-claim-lost-while-opening-is-a-fault"],
      "a-later-part-is-read-without-the-fence",
      ...["an-old-owner-reads-on", "a-read-sees-two-moments"],
    ],
    ["not seen", "no input", "no story has a claim between the claim and the read of another room"],
  ),
  ...all(
    ["an-older-copy-answers-its-owner", "the-fence-counts-before-the-history"],
    ["not seen", "no input", "no story goes back to an older copy, or restores a canvas"],
  ),
  ...all(
    [
      ...["a-hole-looks-like-a-later-beginning", "an-entry-beyond-the-head-is-read"],
      ...["an-entry-beyond-the-head-begins-a-log", "a-log-with-only-its-last-entry-is-broken"],
    ],
    ["not seen", "no input", "no story damages the file"],
  ),
  ...all(
    [
      ...["a-cancelled-wait-is-stored", "a-claim-on-postgres-names-an-old-head"],
      ...["a-commit-on-postgres-checks-without-a-lock", "a-lost-connection-is-a-failure"],
      ...["a-copy-that-need-not-confirm-is-not-named", "one-of-two-copies-is-enough"],
      ...["a-read-on-postgres-sees-two-moments", "a-restored-postgres-hides-its-past"],
      ...["a-search-on-postgres-hides-the-start", "an-ended-connection-is-a-failure"],
      ...["postgres-may-answer-from-old-rows", "postgres-may-be-late"],
      "a-refused-database-keeps-the-tables",
      ...["a-copy-of-postgres-answers", "a-commit-on-postgres-trusts-the-opening"],
      ...["a-read-on-postgres-has-no-order", "a-read-on-postgres-never-stops"],
      "a-batch-with-a-known-edit-fails-on-postgres",
      ...["a-claim-on-postgres-turns-the-positions-around", "an-old-primary-hears-known"],
      "a-search-on-postgres-takes-its-head-from-another-moment",
      ...["a-claim-on-postgres-waits-for-no-standby", "a-foreign-table-stops-the-journal"],
      ...["writes-wait-for-a-standby-without-an-end", "a-write-that-waits-for-nobody-is-stopped"],
      "an-older-server-replaces-the-functions",
      ...["postgres-may-never-flush", "two-servers-open-a-new-postgres-at-once"],
      "a-report-hides-a-refusal",
      "a-silent-connection-is-never-closed",
      ...["a-pool-without-a-time-is-not-reported", "a-statement-may-outlive-its-question"],
      ...[
        "a-renewal-on-postgres-only-reads",
        "a-repeated-batch-on-postgres-is-stored-without-a-lock",
      ],
    ],
    ["not seen", "no input", "every story keeps its canvas in SQLite"],
  ),
  ...all(
    [
      ...["a-search-hides-where-the-log-begins", "a-search-names-a-later-start"],
      ...["a-search-takes-its-head-from-another-moment", "an-edit-id-goes-before-its-entry"],
    ],
    ["not seen", "no effect", "no room asks the journal for an edit yet (#39)"],
  ),
  ...all(
    [
      ...["a-name-is-counted-in-letters", "a-name-may-have-a-zero"],
      ...["small-and-large-letters-are-one-canvas", "two-forms-of-a-letter-are-one-canvas"],
      ...["two-odd-names-are-one-canvas", "a-new-history-may-have-any-name"],
    ],
    [
      "not seen",
      "no input",
      "the names in a story are short and plain, and none of these breaks changes them",
    ],
  ),
  "a-strange-name-is-refused": [
    "another promise",
    "the second canvas of a story has a space in its name, so its room never opens for a page",
  ],
  ...all(
    [
      ...["a-batch-with-a-known-edit-fails", "a-known-edit-hides-a-conflict"],
      ...["a-known-edit-leaves-the-others", "an-old-owner-hears-known"],
      ...["the-same-batch-is-known-and-not-stored", "a-known-edit-is-sent-for-ever"],
    ],
    ["not seen", "no input", "no room gives the journal the ids of its edits yet (#39)"],
  ),
  ...all(
    ["a-file-from-a-newer-version-is-opened", "new-tables-have-the-old-version"],
    ["not seen", "no input", "every story starts with a new file"],
  ),
  "a-claim-hides-an-earlier-history": [
    "not seen",
    "no input",
    "nothing restores a canvas yet (E11)",
  ],
  "a-restored-canvas-hides-its-past": [
    "not seen",
    "no input",
    "nothing restores a canvas yet (E11)",
  ],
  "a-file-from-an-older-version-is-changed": [
    "not seen",
    "no input",
    "each story starts with a new file",
  ],
  "a-new-owner-does-not-know-the-last-batch": [
    "not seen",
    "no effect",
    "a room that claims again reads the log, and never sends the batch of the room before it",
  ],
  ...all(
    [
      ...["the-core-gives-out-its-codecs", "the-packed-core-has-one-more-entry"],
      ...["a-path-alias-reaches-the-codec", "every-page-entry-loads-the-storage"],
    ],
    ["not seen", "no effect", "it changes what a package gives out, and not what its code does"],
  ),
  "load-keeps-the-preview": [
    "not seen",
    "no effect",
    "the page gives the core a new preview after each load",
  ],
  "load-accepts-an-older-position": [
    "not seen",
    "no effect",
    "the page compares the position itself before it asks the core",
  ],
  "stored-accepts-an-older-head": [
    "not seen",
    "no effect",
    "the room only names the head that the core gave it",
  ],
  ...all(
    ["decided-has-the-preview", "decided-lists-forgotten-numbers"],
    ["not seen", "no effect", "neither loop reads the decided copy"],
  ),
  ...all(
    ["shown-has-the-open-group", "a-forgotten-group-stays-on-the-screen"],
    ["not seen", "no effect", "only a page reads the shown copy, and its core never has a group"],
  ),
  ...all(
    ["a-problem-names-another-canvas"],
    [
      "not seen",
      "no effect",
      "a fault of the story explains the problem to the judge of any canvas",
    ],
  ),
  ...all(
    [
      ...["a-page-that-left-stays-in-memory", "a-sleep-stays-on-the-signal"],
      "every-canvas-keeps-its-traps",
      ...["each-failed-save-stays-in-memory", "a-page-that-left-stays-behind-its-edits"],
    ],
    [
      ...(["not seen", "no effect"] as const),
      "it only keeps something in memory. The memory tests of the client and the room count that",
    ],
  ),
  ...all(
    [
      ...["a-revision-is-named-by-its-beginning", "another-file-is-the-same-save"],
      ...["the-order-of-files-makes-another-save", "two-paths-differ-only-in-case"],
      ...["a-path-climbs-out", "a-path-counts-characters", "a-file-is-also-a-folder"],
      ...["an-entry-loses-what-nobody-knows", "a-stored-file-is-overwritten"],
      ...["a-stored-file-is-not-flushed", "a-found-folder-is-not-flushed"],
      "a-failed-flush-above-is-skipped",
      ...["a-save-is-refused-without-asking", "a-late-file-is-still-named"],
      ...["a-known-save-is-decided-again", "a-bad-name-reaches-the-journal"],
      "an-artifact-without-a-name-is-the-canvas",
      ...["a-refused-save-waits-for-memory", "a-stopped-save-is-called-unknown"],
      ...["a-folder-is-trusted-before-its-flush", "two-canvases-get-the-same-space"],
      ...["a-file-without-an-answer-frees-its-space", "a-file-that-just-landed-does-not-count"],
      ...["a-server-sends-files-without-a-limit", "many-servers-keep-no-more-space"],
      "a-save-does-not-wait-for-its-twin",
    ],
    ["not seen", "no effect", "no room loads the package of artifacts yet (#80)"],
  ),
  "a-reading-changes-its-copy": [
    "not seen",
    "no effect",
    "a page reads one copy only, from its first page to its last",
  ],
  ...all(
    ["a-stored-group-is-not-listed", "a-group-forgets-the-preview-that-it-ends"],
    ["not seen", "no effect", "only a page asks for what changed, and its core never has a group"],
  ),
  "a-preview-is-not-listed": [
    "not seen",
    "no effect",
    "the page previews an edit before its device has it and again after, and that lists the first",
  ],
  "an-old-number-gets-a-part": [
    "not seen",
    "no effect",
    "a page that loses an answer opens a new core, and the first answer of a core is whole",
  ],
  "another-answer-goes-on": [
    "not seen",
    "no effect",
    "a page asks after one number, from the first page of an answer to its last",
  ],
  ...all(
    [
      ...["the-first-page-ends-an-answer", "a-page-shows-half-an-answer"],
      "a-stopped-answer-counts",
    ],
    ["not seen", "no input", "each answer of a story has one page"],
  ),
  "the-largest-number-goes-on": [
    "not seen",
    "no input",
    "no core of a story gives as many answers as the largest number",
  ],
  "a-second-answer-hides-the-first": [
    "not seen",
    "no input",
    "the page of a story hears of each answer before its core gives the next one",
  ],
  "a-page-can-write-into-the-picture": [
    "not seen",
    "no effect",
    "it changes only a type, and not what the code does",
  ],
  ...all(
    [
      ...["a-grown-text-loses-its-length", "an-empty-text-becomes-nothing"],
      ...["a-missing-value-becomes-an-empty-text", "a-negative-number-moves-up"],
    ],
    ["not seen", "no input", "a story writes only short texts, none of them empty"],
  ),
  "an-edit-forgets-what-it-made": [
    "not seen",
    "no input",
    "a story never creates one card twice in one edit",
  ],
  "an-id-is-read-as-a-web-address": [
    "not seen",
    "no effect",
    "it only makes the core larger. No id in a story is a web address",
  ],
  "a-preview-knows-its-own-edits": [
    "not seen",
    "no effect",
    "no page reads yet what a preview already knows",
  ],
  ...all(
    ["a-new-page-calls-all-work-old", "an-unknown-history-proves-a-restore"],
    ["not seen", "no effect", "nobody in a story reads `isFromBefore`"],
  ),
  "a-page-never-says-who-it-is": [
    "not seen",
    "no effect",
    "nobody in a story asks a page who it is",
  ],
  "a-page-announces-by-itself": [
    "not seen",
    "no input",
    "no entry of a story comes in the moment in which a look at the closed tabs ends",
  ],
  "a-page-refuses-an-edit-that-the-core-knows": [
    "stopped",
    "the page refuses an edit that it should take, and the story ends there",
  ],
  "a-place-loses-its-part-of-a-pixel": [
    "not seen",
    "no input",
    "no page of a story uses the definitions of an app",
  ],
  ...all(
    ["a-core-of-another-version-answers", "the-core-says-another-version"],
    ["not seen", "no input", "all code of a story has one version"],
  ),
  ...all(
    [
      ...["another-site-uses-our-address", "another-page-opens-the-socket"],
      ...["a-socket-without-a-page-comes-in"],
    ],
    ["not seen", "no input", "a story has no local server"],
  ),
  ...all(
    [
      ...["a-left-out-node-is-not-counted", "a-canvas-has-loaded-too-early"],
      ...["a-canvas-that-nobody-waits-for-ends-the-process"],
      ...["a-refused-edit-leaves-the-list", "nobody-hears-that-it-may-be-saved"],
      ...["on-this-device-before-it-is"],
    ],
    ["not seen", "no input", "a story opens the client, and not the open canvas around it"],
  ),
  ...all(
    ["a-closed-tab-without-room-is-forgotten", "a-list-grows-without-end"],
    ["not seen", "no input", "no story has 500 edits that are not saved"],
  ),
  ...all(
    ["stored-accepts-a-higher-head", "load-accepts-entries-after-a-gap"],
    ["not seen", "no effect", "both loops name only the position that the core has"],
  ),
  "a-number-from-the-future-gets-a-part": [
    "not seen",
    "no effect",
    "a page asks only after the number that its core gave it",
  ],
  "a-group-is-sent-after-its-own-head": [
    "not seen",
    "no effect",
    "the room takes the entries, and counts their positions itself",
  ],
  "a-preview-hides-a-forgotten-edit": [
    "not seen",
    "no effect",
    "no page reads yet what a preview already knows",
  ],
  "a-dropped-group-leaves-out-old-answers": [
    "not seen",
    "no effect",
    "the room gives a reason only for a group of one new edit",
  ],
  "a-dropped-group-keeps-the-old-floor": [
    "not seen",
    "no effect",
    "the next edit of the client raises the floor again",
  ],
  ...all(
    ["a-replaced-false-is-stored-as-nothing"],
    ["not seen", "no input", "every value in a story is a text"],
  ),
  ...all(
    ["a-large-run-loses-its-high-bits"],
    ["not seen", "no input", "the runs of a story are 1 and 2"],
  ),
  ...all(
    ["a-later-field-twice-is-allowed"],
    ["not seen", "no input", "an object of a story that has a field twice has only two"],
  ),
};
