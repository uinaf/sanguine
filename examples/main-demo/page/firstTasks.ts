import { firstWeek, Task } from "../plan.ts";

const titles = [
  ...["Choose the date", "Ask the neighbours", "Write to the town", "Draw the street plan"],
  ...["Find a stage", "Book the band", "Book the choir", "Invite the school"],
  ...["Rent 60 tables", "Rent 240 chairs", "Borrow the tents", "Count the plugs"],
  ...["Order the lights", "Rent a generator", "Plan the parking", "Close the street"],
  ...["Find ten helpers", "Name a lead helper", "Ask the fire brigade", "Book first aid"],
  ...["Set the budget", "Ask for donations", "Open a cash box", "Insure the day"],
  ...["Design the poster", "Print the poster", "Hang the poster", "Tell the newspaper"],
  ...["Plan the menu", "Find three bakers", "Order the bread", "Order the drinks"],
  ...["Borrow the grill", "Buy the cups", "Plan the games", "Buy the prizes"],
  ...["Order the bins", "Write the rain plan", "Clean the street", "Thank everybody"],
];

export const firstTasks = () =>
  titles.map((title, at) =>
    Task.create({ title, week: firstWeek }, { x: (at % 5) * 206, y: Math.floor(at / 5) * 92 }),
  );
