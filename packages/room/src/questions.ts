import type { Question } from "@sanguine.build/proto/v1";

import type { Asked, Look, Verdict } from "./look.ts";

export type Inquiry<From> = Asked & { readonly from: From; readonly question: Question };

export type Settled = Extract<Verdict, { tag: "there" | "not there" }>;

/**
 * The questions of the pages about edits that they do not know the end of (E12). A new one is looked at
 * alone. `goOn` looks at all, so call it only when the journal has answered or the log has grown.
 */
export function openQuestions<From>(
  look: Look,
  answer: (inquiry: Inquiry<From>, verdict: Settled) => void,
) {
  const open = new Set<Inquiry<From>>();

  function lookAt(inquiry: Inquiry<From>): void {
    const verdict = look.judge(inquiry);

    if (verdict.tag === "ask") {
      look.ask(inquiry);
    } else if (verdict.tag !== "wait") {
      open.delete(inquiry);
      answer(inquiry, verdict);
    }
  }

  return {
    add: (from: From, question: Question): void => {
      const inquiry = { from, question, named: question, seen: undefined, isAsking: false };

      open.add(inquiry);
      lookAt(inquiry);
    },
    goOn: (): void => {
      for (const inquiry of open) {
        lookAt(inquiry);
      }
    },
    leaves: (from: From): void => {
      for (const inquiry of open) {
        if (inquiry.from === from) {
          open.delete(inquiry);
          look.forget(inquiry);
        }
      }
    },
  };
}
