import type { OpenDrawing } from "@sanguine.build/client/drawing";
import { createElement, type MouseEvent, type ReactNode } from "react";

import { keyOf, type Problem } from "./problems.ts";
import { describeWork, type Unsaved } from "./words.ts";

/** `item`: the unsaved work that the action is about. `null` for a new stroke or change. */
export type Act = (acting: Promise<void>, item: string | null) => void;

type ProblemProps = {
  readonly problems: ReadonlyArray<Problem>;
  readonly dismiss: (problem: Problem) => void;
};

/** What failed and is on no other list. It stays until the person has read it. */
export const ProblemList = ({ problems, dismiss }: ProblemProps): ReactNode =>
  createElement(
    "div",
    { className: "sanguine-unsaved", role: "group", "aria-label": "Problems", tabIndex: -1 },
    problems.map((each) =>
      createElement(
        "div",
        { key: keyOf(each), role: "alert" },
        createElement(
          "p",
          null,
          each.times === 1 ? each.text : `${each.text} (${each.times} times)`,
        ),
        createElement(
          "button",
          {
            ...{ type: "button", "aria-label": `Dismiss: ${each.text}` },
            onClick: ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
              currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
              dismiss(each);
            },
          },
          "Dismiss",
        ),
      ),
    ),
  );

type Props = Pick<OpenDrawing, "drop" | "sendAgain"> & {
  readonly unsaved: ReadonlyArray<Unsaved>;
  readonly act: Act;
};

/** What was not saved, or may be saved. Nothing here goes out before the person says so. */
export function UnsavedList({ unsaved, drop, sendAgain, act }: Props): ReactNode {
  const button = (id: string, name: string, what: string, begin: () => Promise<void>): ReactNode =>
    createElement(
      "button",
      {
        ...{ type: "button", "aria-label": `${name}: ${what}` },
        onClick: ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
          currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
          act(begin(), id);
        },
      },
      name,
    );

  return createElement(
    "div",
    {
      className: "sanguine-unsaved",
      role: "group",
      "aria-label": "Unsaved",
      tabIndex: -1,
    },
    unsaved.map((each) => {
      const { id, code, message, next, isOnDevice, canSendAgain } = each;
      const what = describeWork(each);
      const heading = code === "unknown" ? "May be saved" : "Not saved";
      const lost = isOnDevice ? "" : " It is only on this page, and lost when you close it.";

      return createElement(
        "div",
        { key: id, role: "alert" },
        createElement("p", null, `${heading}: ${what}. ${message} ${next}${lost}`),
        canSendAgain && button(id, "Send again", what, () => sendAgain(id)),
        button(id, "Drop it", what, () => drop(id)),
      );
    }),
  );
}
