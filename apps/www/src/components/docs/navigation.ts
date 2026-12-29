import { packages } from "./packages.ts";

export const quickstart = [
  ["start", "Start the server"],
  ["share", "Share an edit"],
  ["undo", "Undo the planner’s edits", "Undo an agent’s changes"],
  ["task", "Define a task"],
  ["effect-server", "Try the Effect server"],
  ["artist", "Draw with OpenCode", "feather artist selective undo"],
  ["packages", "Packages"],
] as const;

export const limits = [
  ["undo", "Which changes can I undo?"],
  ["restart", "What survives a restart?"],
  ["hosts", "Which host fits?"],
] as const;

export const groups = [
  [
    "Start here",
    [
      ["/docs/", "Quickstart"],
      ["/docs/#examples", "Examples"],
    ],
  ],
  [
    "Guides",
    [
      ["/docs/core/", "Define a canvas"],
      ["/docs/#share", "Share edits"],
      ["/docs/#undo", "Undo the planner’s edits"],
      ["/docs/#artist", "Draw with OpenCode"],
      ["/docs/limits/#restart", "Save and reconnect"],
    ],
  ],
  [
    "Reference",
    [
      ["/docs/#packages", "Packages"],
      ["/docs/limits/", "Limits and recovery"],
    ],
  ],
] as const;

const entries = [
  ...groups.flatMap(([, links]) => [...links]),
  ...quickstart.map(([id, title, keywords]) => [`/docs/#${id}`, title, keywords] as const),
  ...limits.map(([id, title]) => [`/docs/limits/#${id}`, title] as const),
  ...packages.map(
    ([name, title, description]) => [`/docs/${name}/`, `${name} · ${title}`, description] as const,
  ),
];

export const results = new Map<string, { label: string; keywords: string }>();

for (const [href, label, description] of entries) {
  const alias = results.get(href)?.label ?? "";
  results.set(href, { label, keywords: description ?? (alias === label ? "" : alias) });
}
