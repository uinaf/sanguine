import type { Tab } from "./stage.ts";

export const offline = "Kept on this device. No connection";

export const askPlanner = "Move every task one week later";

export const weekOf = (tab: Tab, title: string) => async () => String((await tab.weeks())[title]);

export const moved = (cards: number) =>
  `Planner, for you: ${askPlanner}. ${cards} cards. Finished | Undo`;
