import type { OpenDrawing } from "@sanguine.build/client/drawing";
import { createElement, type MouseEvent, type ReactNode } from "react";

import { describeWork, type Unsaved } from "./words.ts";

type Props = Pick<OpenDrawing, "drop" | "sendAgain"> & {
  readonly unsaved: ReadonlyArray<Unsaved>;
  readonly act: (acting: Promise<void>) => void;
};

/** What was not saved, or may be saved. Nothing here goes out before the person says so. */
export function UnsavedList({ unsaved, drop, sendAgain, act }: Props): ReactNode {
  const button = (name: string, what: string, begin: () => Promise<void>): ReactNode =>
    createElement(
      "button",
      {
        ...{ type: "button", "aria-label": `${name}: ${what}` },
        onClick: ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
          currentTarget.closest<HTMLElement>('[role="group"]')?.focus();
          act(begin());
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
        canSendAgain && button("Send again", what, () => sendAgain(id)),
        button("Drop it", what, () => drop(id)),
      );
    }),
  );
}
