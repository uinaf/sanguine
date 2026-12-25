import { Task } from "../plan.ts";

const titles = [
  "Talk to five customers",
  "Write down their needs",
  "Sketch the first screen",
  "Choose a name",
  "Build the first version",
  "Try it with a friend",
  "Fix what confused them",
  "Write the help page",
  "Set the price",
  "Invite ten people",
  "Read what they say",
  "Open it to everybody",
];

export const firstTasks = () =>
  titles.map((title, at) =>
    Task.create(
      { title, week: 1 + Math.floor(at / 2) },
      { x: (at % 4) * 236, y: Math.floor(at / 4) * 112 },
    ),
  );
