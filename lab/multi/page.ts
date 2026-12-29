import { board } from "../../apps/www/src/drawing/board.ts";
import { button, element, label, paper } from "../../apps/www/src/drawing/controls.ts";
import { openDrawing } from "./client.ts";
import { replay } from "./replay.ts";
import { recoveryDialog } from "./recovery-dialog.ts";
import { sharedMenu } from "./menu.ts";

export async function startCanvas() {
  const status = label("save");

  const denied = new AbortController();

  const showDenial = () => {
    label("studio").hidden = true;
    paper.replaceChildren();
    label("controls").hidden = true;
    label("colors").hidePopover();
    label("options").hidePopover();
    button("menu").disabled = true;
    button("undo").disabled = true;
    status.textContent = "Access denied";
    status.removeAttribute("title");
    status.removeAttribute("data-writer");
    element("#fallback h1").textContent = "This profile can no longer open the drawing.";
    element("#fallback p").textContent = "Edits saved only on this device stay here.";
    label("fallback").hidden = false;
  };

  const opened = await openDrawing((message) => {
    status.textContent = message;
  }, denied).catch((error: unknown) => {
    if (!denied.signal.aborted) {
      throw error;
    }
  });

  if (!opened || denied.signal.aborted) {
    opened?.close();
    showDenial();

    return;
  }

  const room = opened;
  label("studio").hidden = false;
  const view = board((id, ink) => void room.save(id, ink).catch(reportError));
  let inspecting = false;

  const menu = sharedMenu(
    (id) => view.jumpTo(id),
    room,
    () => {
      inspecting = true;
      render();
    },
  );

  room.join(paper);
  const recovery = recoveryDialog(status, room);
  let rendered: ReturnType<typeof room.marks> | undefined;

  const player = replay(room, view, () => {
    rendered = undefined;
    render();
  });

  const undo = button("undo");
  undo.hidden = false;
  undo.onclick = async () => {
    const message = await room.undo();

    if (message && !denied.signal.aborted && !player.active()) {
      status.textContent = message;
    }
  };

  function shortcut(event: KeyboardEvent) {
    if (
      (event.metaKey || event.ctrlKey) &&
      !event.altKey &&
      !event.shiftKey &&
      event.key.toLowerCase() === "z" &&
      !player.active() &&
      !document.querySelector("dialog[open]")
    ) {
      event.preventDefault();
      undo.click();
    }
  }

  window.addEventListener("keydown", shortcut);

  function render() {
    if (player.active()) {
      return;
    }

    recovery.render();
    inspecting = inspecting && room.viewOnly() && Boolean(room.reportHistory());
    view.inspect(room.viewOnly());
    label("studio").inert = room.viewOnly() && !inspecting;
    label("controls").inert = room.viewOnly();
    undo.disabled = !room.canUndo();
    const { author, position } = room.notice();
    const marks = room.marks();

    if (marks !== rendered) {
      view.render(marks);
      rendered = marks;
    }

    menu(author, position, room.confirmedMine());
  }

  const unsubscribe = room.subscribe(render);
  render();
  label("fallback").hidden = true;

  function close() {
    window.removeEventListener("pagehide", close);
    denied.signal.removeEventListener("abort", block);
    unsubscribe();
    window.removeEventListener("keydown", shortcut);
    player.close();
    recovery.dispose();
    view.dispose();
    room.close();
  }

  function block() {
    close();
    showDenial();
  }

  window.addEventListener("pagehide", close);
  denied.signal.addEventListener("abort", block);
}
