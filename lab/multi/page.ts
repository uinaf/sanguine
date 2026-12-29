import { board } from "../../apps/www/src/drawing/board.ts";
import { label, paper } from "../../apps/www/src/drawing/controls.ts";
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
  const menu = sharedMenu((id) => view.jumpTo(id), room);
  room.join(paper);
  const recovery = recoveryDialog(status, room);
  const player = replay(room, view, render);

  function render() {
    if (player.active()) {
      return;
    }

    recovery.render();
    const { author, position } = room.notice();
    view.render(room.marks());
    menu(author, position, room.confirmedMine());
  }

  const unsubscribe = room.subscribe(render);
  render();
  label("fallback").hidden = true;
  label("controls").inert = false;
  window.addEventListener(
    "pagehide",
    () => {
      unsubscribe();
      player.close();
      recovery.dispose();
      view.dispose();
      room.close();
    },
    { once: true },
  );
}
