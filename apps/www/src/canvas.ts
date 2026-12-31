import { bindTools, button, element, label, paper } from "./drawing/controls.ts";
import { surface } from "@sanguine.build/client/editor";
import type { BoardCallbacks } from "./drawing/shared.ts";
import { enableOffline } from "./offline/register.ts";
import { openDevice } from "./room/device.ts";

const notice = element<HTMLElement>(".notice:has(#loading)");
const status = label("save");
const options = label("options");
const help = element<HTMLDialogElement>("dialog");

function problem(message: string, retry: () => void) {
  label("loading").textContent = message;
  button("retry").onclick = retry;
  notice.hidden = false;
}

function mountPrivate(room: Awaited<ReturnType<typeof openDevice>>) {
  const undo = button("undo");
  const redo = button("redo");
  let pending = 0;
  let failed = false;
  let drawing = false;
  const discard = button("discard");

  function block() {
    label("studio").inert = failed && !drawing;
  }

  function resume() {
    failed = false;
    block();
    notice.hidden = true;
    render();
  }

  discard.onclick = () => {
    room.discard();
    resume();
  };

  function render() {
    view.render(room.marks());
    undo.disabled = failed || pending > 0 || !room.canUndo();
    redo.disabled = failed || pending > 0 || !room.canRedo();
    button("retry").disabled = pending > 0;
    discard.disabled = pending > 0;
    status.textContent = failed
      ? "Not saved"
      : pending
        ? "Saving…"
        : room.marks().length
          ? "Saved on this device"
          : "Private · This device";
  }

  async function change(write: () => Promise<void>, isNewStroke = false) {
    if (failed && write !== room.retry && !isNewStroke) {
      return;
    }

    pending++;

    try {
      const saved = write();
      render();
      await saved;

      if (write === room.retry) {
        resume();
      }
    } catch (error) {
      failed = true;
      block();
      const stale = room.staleStep();
      button("retry").hidden = stale;
      discard.textContent = stale ? "Return to drawing" : "Discard unsaved changes";
      discard.hidden = false;
      problem(
        Error.isError(error) ? error.message : "Couldn’t save this change.",
        () => void change(room.retry),
      );
    } finally {
      pending--;
      render();
    }
  }

  const view = board({
    save: (id, ink) => void change(() => room.save(id, ink), id === null),
    saveAll: (changes) => void change(() => room.saveAll(changes)),
    strokePreview(active) {
      drawing = active;

      if (failed) {
        block();
      }
    },
    addAll(inks) {
      let added: ReadonlyArray<string> = [];
      void change(() => {
        const { ids, saved } = room.addAll(inks);
        added = ids;

        return saved;
      });

      return added;
    },
  });

  undo.onclick = () => void change(() => room.undo());
  redo.onclick = () => void change(() => room.redo());
  window.addEventListener("keydown", (event) => {
    if (
      help.open ||
      event.altKey ||
      !(event.ctrlKey || event.metaKey) ||
      event.key.toLowerCase() !== "z"
    ) {
      return;
    }

    event.preventDefault();

    if (event.repeat && pending) {
      return;
    }

    if (event.shiftKey ? room.canRedo() : room.canUndo()) {
      void change(event.shiftKey ? room.redo : room.undo);
    }
  });

  room.onFailure(view.commitMove);

  const unsubscribe = room.subscribe(render);
  render();
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) {
      unsubscribe();
      view.dispose();
      room.close();
    }
  });
}

function board(callbacks: BoardCallbacks) {
  const example = element<SVGSVGElement>("#example");

  const view = surface(
    paper,
    {
      ...callbacks,
      select: () => {},
      zoom: (percent) => {
        button("fit").textContent = `${percent}%`;
      },
    },
    example,
  );

  const origin = document.createElementNS("http://www.w3.org/2000/svg", "g");
  origin.id = "origin";
  origin.setAttribute("pointer-events", "none");
  origin.setAttribute("fill", "none");
  origin.setAttribute("stroke-linecap", "round");
  origin.setAttribute("stroke-linejoin", "round");
  origin.append(...example.children);
  paper.prepend(origin);
  example.setAttribute("aria-hidden", "true");
  label("fallback").after(example);
  bindTools(view);
  button("in").onclick = () => view.zoom(1.2);
  button("out").onclick = () => view.zoom(1 / 1.2);
  button("fit").onclick = () => {
    view.fit();
    options.hidePopover();
  };

  return view;
}

declare const __RESTRICTED_CANVAS__: boolean;

export async function startCanvas() {
  button("about").onclick = () => {
    options.hidePopover();
    help.showModal();
  };

  notice.hidden = true;
  status.textContent = "Opening…";

  try {
    if (__RESTRICTED_CANVAS__) {
      const { join } = await import("./drawing/shared.ts");
      await join(board);
    } else {
      const room = await openDevice();
      window.scrollTo(0, 0);
      label("studio").hidden = false;

      try {
        mountPrivate(room);
      } catch (cause) {
        room.close();
        throw cause;
      }

      void enableOffline();
      label("controls").inert = false;
    }

    label("fallback").hidden = true;
  } catch (error) {
    label("studio").hidden = true;
    status.textContent = "Unavailable";
    problem(
      Error.isError(error) ? error.message : "Couldn’t open this drawing.",
      () => void startCanvas(),
    );
  }
}
