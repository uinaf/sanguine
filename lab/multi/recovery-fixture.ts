import { openDrawing } from "./client.ts";
import { recoveryDialog } from "./recovery-dialog.ts";

const room = await openDrawing();
const status = document.createElement("span");

status.id = "save";

const add = document.createElement("button");

add.textContent = "Draw";

add.onclick = () => {
  void room.save(null, '{"d":"M5 5L10 10","color":"red","width":4,"x":0,"y":0}');
};

document.body.append(status, add);

const dialog = recoveryDialog(status, room);

room.subscribe(dialog.render);

dialog.render();

window.addEventListener("pagehide", () => room.close(), { once: true });
