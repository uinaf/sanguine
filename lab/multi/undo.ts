import type { Tab } from "@sanguine.build/client";
import { openCopies, openOn, reviewState } from "@sanguine.build/client/inside";
import { Drawing } from "../page/stroke.ts";
import { undoWaitMs } from "./limits.ts";
import { undoGesture, type inverse } from "./gesture.ts";

export async function applyUndo(
  tab: Tab,
  gesture: NonNullable<Awaited<ReturnType<typeof inverse>>>,
  remaining: () => number,
  denied: () => boolean,
  hidden: () => boolean,
) {
  await using page = await openOn(Drawing, Drawing.name, {
    ...tab,
    copies: openCopies(Drawing),
  });

  const deadline = AbortSignal.timeout(Math.min(undoWaitMs, Math.max(0, remaining())));

  const stop = () => {
    void Promise.resolve(page[Symbol.asyncDispose]()).catch(tab.report);
  };

  deadline.addEventListener("abort", stop, { once: true });

  try {
    await page.loaded;

    if (denied()) {
      return { status: 403 };
    }

    const answer = await undoGesture(page, gesture, async () =>
      denied() ? "denied" : hidden() ? "hidden" : undefined,
    );

    if (answer === "hidden" || answer === "denied") {
      return { status: answer === "hidden" ? 410 : 403 };
    }

    if (answer === "saved") {
      return { status: 204, position: reviewState(page).position };
    }

    return { status: answer === "changed" ? 409 : answer === "limit" ? 422 : 503 };
  } finally {
    deadline.removeEventListener("abort", stop);
  }
}
