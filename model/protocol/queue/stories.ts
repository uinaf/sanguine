import type { SavedStories } from "../case.ts";

/** The shortest story for each missing guard. */
export const queueStories: SavedStories = {
  "the page sends an older edit": {
    promise: "a page sends an older edit",
    story: ["the page sends the older edit"],
  },
  "an earlier undo escapes a later hold": {
    promise: "a request goes before an older edit is settled",
    story: ["the page looks at the closed tabs", "the page sends an undo"],
  },
  "an undo in the queue goes alone": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page looks at the closed tabs",
      "the page sends an undo",
      "the server stores an undo",
      "a copy of the device saves the older edit",
    ],
  },
  "a later undo passes the older edit": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page looks at the closed tabs",
      "the person makes a text",
      "the page sends a text",
      "the server stores a text",
      "the person makes a new undo",
      "the page sends a new undo",
      "the server stores a new undo",
      "a copy of the device saves the older edit",
    ],
  },
  "an undo is sent again too early": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the other tab closes",
      "the page sends an undo",
      "the page looks at the closed tabs",
      "the server stores an undo",
      "the connection ends and comes back",
      "the page sends an undo",
      "a copy of the device saves the older edit",
    ],
  },
  "'not in the log' counts as an end": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      'the server says "not in the log" about the older edit',
      'the page hears "not in the log" about the older edit',
      "the page sends an undo",
      "the server stores an undo",
      "a copy of the device saves the older edit",
    ],
  },
  "`unknown` counts as an end": {
    promise: "a request goes before an older edit is settled",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      "the page sends a move",
      "the person makes a new undo",
      "the start of the log passes the older places",
      'the server says "unknown" about the older edit',
      'the page hears "unknown" about the older edit',
      "the page sends a new undo",
    ],
  },
  "`place_above_head` counts as an end": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      'the server says "place_above_head" about the older edit',
      'the page hears "place_above_head" about the older edit',
      "the page sends an undo",
      "the server stores an undo",
      "a copy of the device saves the older edit",
    ],
  },
  "an undo goes before the page has the entry": {
    promise: "a request goes before its page shows what it works on",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      "a copy of the device saves the older edit",
      'the server says "saved" about the older edit',
      'the page hears "saved" about the older edit',
      "the page sends an undo",
    ],
  },
  "a snapshot head clears the hold": {
    promise: "an older edit goes away, and nobody proved or dropped it",
    story: [
      "the page asks for the older edit",
      "a copy of the device saves the older edit",
      'the server says "saved" about the older edit',
      'the page hears "saved" about the older edit',
      "the page comes back after a long time and gets the whole canvas",
    ],
  },
  "an ordinary `unknown` holds back an undo": {
    promise: "somebody waits for ever",
    story: [
      "the page looks at the closed tabs",
      "the page sends a move",
      "the start of the log passes the older places",
      'the server says "unknown" about a move',
      'the page hears "unknown" about a move',
    ],
  },
  "an entry comes after `unknown`, and nobody looks": {
    promise: "somebody waits for ever",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      "the person makes a text",
      "the page sends a text",
      "the start of the log passes the older places",
      'the server says "unknown" about the older edit',
      "the server stores a text",
      'the page hears "unknown" about the older edit',
      'the page hears "saved" about a text',
      "an operator restores the canvas to 0 entries",
      "a copy of the device saves the older edit",
      "the page gets the entry of the older edit",
    ],
  },
  "the page asks only once": {
    promise: "an unanswered question is lost on reconnect",
    story: [
      "the page asks for the older edit",
      "the page comes back after a long time and gets the whole canvas",
    ],
  },
  "a change waits too": {
    promise: "somebody waits for ever",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      'the server says "not in the log" about the older edit',
      'the page hears "not in the log" about the older edit',
    ],
  },
  "a Stop waits too": {
    promise: "somebody waits for ever",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      'the server says "not in the log" about the older edit',
      'the page hears "not in the log" about the older edit',
    ],
  },
  "an undo from before a restore goes": {
    promise: "a request from before a restore goes by itself",
    story: [
      "the page looks at the closed tabs",
      "a copy of the device saves the older undo",
      "the page gets the entry of the older undo",
      "an operator restores the canvas to 0 entries",
      "the page sends an undo",
    ],
  },
  "an undo goes before the look at the closed tabs": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page sends an undo",
      "the server stores an undo",
      "a copy of the device saves the older undo",
    ],
  },
  "an older undo that was never sent holds nothing": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page looks at the closed tabs",
      "the page sends an undo",
      "the server stores an undo",
      "a copy of the device saves the older undo",
    ],
  },
  "an older edit stays in a full tab": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page looks at the closed tabs",
      "the page sends an undo",
      "the server stores an undo",
      "a copy of the device saves the older edit",
    ],
  },
  "the page takes the undo of somebody else": {
    promise: "an edit goes out for somebody else",
    story: ["the page looks at the closed tabs", "the page sends a start"],
  },
  "a cancel takes the older edit with it": {
    promise: "an older edit goes away, and nobody proved or dropped it",
    story: ["the person cancels an undo"],
  },
  "an undo waits after a drop": {
    promise: "somebody waits for ever",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      'the server says "not in the log" about the older edit',
      'the page hears "not in the log" about the older edit',
      "the person drops the older edit",
    ],
  },
  "an undo of the same run counts as proof": {
    promise: "an older edit goes away, and nobody proved or dropped it",
    story: ["somebody undoes the run", "the page gets the entry of their undo in 1"],
  },
  "an ambiguous reply clears a hold": {
    promise: "an older edit goes away, and nobody proved or dropped it",
    story: [
      "the page looks at the closed tabs",
      "the page asks for the older edit",
      'the server says "different content" about the older edit',
      'the page hears "different content" about the older edit',
    ],
  },
  "a drop also drops its twin": {
    promise: "an older edit goes away, and nobody proved or dropped it",
    story: ["the page looks at the closed tabs", "the person drops the older undo"],
  },
  "an old miss permits a retry": {
    promise: "a request retries without a miss from this owner",
    story: [
      "the page looks at the closed tabs",
      "the page asks for an undo",
      'the server says "not in the log" about an undo',
      'the page hears "not in the log" about an undo',
      "the connection ends and comes back",
      "the page sends an undo",
    ],
  },
  "an older page writes 'not saved'": {
    promise: "an older edit lands behind a request that came after it",
    story: [
      "the page looks at the closed tabs",
      'an older page has the record, and hears "not in the log" about the older undo',
      "the person makes a new undo",
      "the page sends a new undo",
      "the server stores a new undo",
      "a copy of the device saves the older undo",
    ],
  },
  "an older page hears `unknown`": {
    promise: "a request goes before an older edit is settled",
    story: [
      "the page looks at the closed tabs",
      "the start of the log passes the older places",
      'an older page has the record, and hears "unknown" about the older undo',
      "the person makes a new undo",
      "the page sends a new undo",
    ],
  },
};
