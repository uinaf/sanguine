import { enableOffline } from "../../apps/www/src/offline/register.ts";
import { startCanvas as start } from "./page.ts";

export function startCanvas() {
  void enableOffline();

  return start();
}
