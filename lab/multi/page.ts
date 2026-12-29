import { board } from "../../apps/www/src/drawing/board.ts";
import { button, label, paper } from "../../apps/www/src/drawing/controls.ts";
import { openDrawing } from "./client.ts";
import { replay } from "./replay.ts";
import { recoveryDialog } from "./recovery-dialog.ts";
import { sharedMenu } from "./menu.ts";

export async function startCanvas() {
  const status = label("save");

  const room = await openDrawing((offline) => {
    status.textContent = offline ? "Offline" : "Connecting…";
  });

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
  const player = replay(room, view, render);
  const undo = button("undo");
  undo.hidden = false;
  undo.onclick = async () => {
    const message = await room.undo();

    if (message && !player.active()) {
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
    view.render(room.marks());
    menu(author, position, room.confirmedMine());
  }

  const unsubscribe = room.subscribe(render);
  render();
  label("fallback").hidden = true;
  window.addEventListener(
    "pagehide",
    () => {
      unsubscribe();
      window.removeEventListener("keydown", shortcut);
      player.close();
      recovery.dispose();
      view.dispose();
      room.close();
    },
    { once: true },
  );
}
