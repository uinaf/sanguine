import { button, element, label } from "./drawing/controls.ts";
import { board } from "./drawing/board.ts";
import { enableOffline } from "./offline/register.ts";
import { openDevice } from "./room/device.ts";

const notice = element<HTMLElement>(".notice");
const status = label("save");
const options = label("options");
const help = element<HTMLDialogElement>("dialog");

function problem(message: string, retry: () => void) {
  label("loading").textContent = message;
  button("retry").onclick = retry;
  notice.hidden = false;
}

function mount(room: Awaited<ReturnType<typeof openDevice>>) {
  const undo = button("undo");
  const redo = button("redo");
  let pending = 0;
  let failed = false;
  const discard = button("discard");

  function resume() {
    failed = false;
    label("studio").inert = false;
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

  async function change(write: () => Promise<void>) {
    if (failed && write !== room.retry) {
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
      label("studio").inert = true;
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

  const view = board((id, ink) => void change(() => room.save(id, ink)));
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
    (event.shiftKey ? redo : undo).click();
  });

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

export async function startCanvas() {
  button("about").onclick = () => {
    options.hidePopover();
    help.showModal();
  };

  notice.hidden = true;
  status.textContent = "Opening…";

  try {
    const room = await openDevice();
    window.scrollTo(0, 0);
    label("studio").hidden = false;

    try {
      mount(room);
    } catch (cause) {
      room.close();
      throw cause;
    }

    label("fallback").hidden = true;
    label("controls").inert = false;
    void enableOffline();
  } catch (error) {
    label("studio").hidden = true;
    status.textContent = "Unavailable";
    problem(
      Error.isError(error) ? error.message : "Couldn’t open this drawing.",
      () => void startCanvas(),
    );
  }
}
