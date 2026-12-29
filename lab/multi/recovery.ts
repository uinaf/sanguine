import { keyOf, personOf, type Device, type Kept } from "@sanguine.build/client";
import {
  historyOf,
  reviewState,
  type LiveCanvas,
  type Unsaved,
} from "@sanguine.build/client/inside";
import type { Mark } from "../../apps/www/src/drawing/surface.ts";
import type { Drawing } from "../page/stroke.ts";
import { is, string } from "valibot";

export function trackedDevice(device: Device) {
  let record: Kept | undefined;

  const tracked: Device = {
    ...device,
    async load() {
      record = await device.load();

      return record;
    },
    async keep(next, closed) {
      await device.keep(next, closed);
      record = next;
    },
    ...(device.startAnew && {
      async startAnew() {
        record = undefined;
        await device.startAnew?.();
      },
    }),
  };

  return { device: tracked, record: () => record };
}

export function recovery(
  canvas: LiveCanvas<typeof Drawing>,
  record: () => Kept | undefined,
  checked: () => string | undefined,
  confirmed: () => ReadonlyArray<Mark>,
  removed: ReadonlySet<string>,
) {
  const busy = new Set<string>();

  function review(edit: Unsaved) {
    const you = canvas.you();
    const owner = you && personOf(you);
    const history = historyOf(canvas);
    const { position } = reviewState(canvas);
    const state = canvas.saveState();
    const kept = record();
    const item = kept?.unseen.find(({ edit: stored }) => keyOf(stored) === edit.id);
    const changes = edit.work.kind === "changes" ? edit.work.changes : [];
    const change = changes.length === 1 ? changes[0] : undefined;
    const hidden = changes.some((item) => removed.has(item.node));
    const current = hidden ? undefined : confirmed().find((mark) => mark.id === change?.node);
    const ink = change?.fields["ink"];
    const stroke = change?.type === "stroke" && is(string(), ink);

    const action =
      !change || !is(string(), ink)
        ? "Change"
        : change.kind === "create"
          ? "Add stroke"
          : ink === ""
            ? "Erase stroke"
            : "Change stroke";

    const available = !!owner && checked() === owner && !busy.has(edit.id);

    const sameHistory =
      !!history.now &&
      history.now === history.shown &&
      item?.historyId === history.now &&
      item.edit.madeIn === history.now;

    const canSend =
      !hidden &&
      available &&
      !you?.agent &&
      edit.code === "never_sent" &&
      edit.canSendAgain &&
      edit.isOnDevice &&
      kept?.person === owner &&
      sameHistory &&
      item?.how.state === "left" &&
      item.edit.run === 0 &&
      stroke &&
      (change.kind === "create" ? !current : !!current) &&
      !state.why &&
      !state.isOlder &&
      !state.waiting;

    function validate(choice: "send" | "discard") {
      if (
        !canvas.unsaved().includes(edit) ||
        canvas.you() !== you ||
        historyOf(canvas).now !== history.now ||
        reviewState(canvas).position !== position
      ) {
        throw new Error("This drawing changed. Check the edit again.");
      }

      const latest = review(edit);

      if (!available || !latest.available || (choice === "send" && !(canSend && latest.canSend))) {
        throw new Error("This action is unavailable. Check the edit again.");
      }
    }

    return {
      edit,
      action,
      hidden,
      current,
      ink: !hidden && is(string(), ink) ? ink : undefined,
      available,
      canSend,
      sameHistory,
      async decide(choice: "send" | "discard", confirm: (question: string) => boolean) {
        validate(choice);

        const consequence =
          choice === "send"
            ? `${edit.next} An older device copy can also repeat a saved change. Send this edit to everyone?`
            : "Forget this edit on this device? You cannot recover it here. This won’t undo anything already saved.";

        if (!confirm(`${action} · ${edit.id}\n${edit.message}\n${consequence}`)) {
          return;
        }

        validate(choice);
        busy.add(edit.id);

        try {
          if (choice === "discard") {
            await canvas.drop(edit.id);
          } else if (choice === "send") {
            const answer = await canvas.sendAgain(edit.id);

            if (answer.status !== "saved") {
              throw new Error(answer.message);
            }
          }
        } finally {
          busy.delete(edit.id);
        }
      },
    };
  }

  return () => canvas.unsaved().map(review);
}
