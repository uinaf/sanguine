import { spend, withJournal, withStory } from "./change.ts";
import type { Steps } from "./change.ts";
import { checkedOf, isAfterStart, isWhole } from "./state.ts";
import type { Rules, State } from "./state.ts";

/** A person at the side of the operator. Both ways to an earlier canvas create a new history id. */
export const operatorSteps = (rules: Rules, state: State): Steps => [
  ...backups(state),
  ...goesBack(rules, state),
];

const backups = (state: State): Steps => {
  const { journal, backup, story } = state;

  if (story.left.restore === 0) {
    return [];
  }

  if (!backup) {
    return [
      {
        name: "somebody makes a backup",
        next: { ...state, backup: { journal, damage: story.damage } },
      },
    ];
  }

  const paid = withStory(spend(state, "restore"), { damage: backup.damage });

  return [
    {
      name: `the operator restores the backup with ${backup.journal.log.length} entries`,
      next: {
        ...paid,
        journal: { ...backup.journal, history: journal.history + 1 },
        backup: story.left.restore > 1 ? backup : null,
      },
    },
  ];
};

const goesBack = (rules: Rules, state: State): Steps => {
  const { journal, story } = state;

  if (story.left.goBack === 0) {
    return [];
  }

  return Array.from({ length: journal.log.length }, (_, position) => position).flatMap(
    (position) => {
      const before = checkedOf(journal).filter((each) => each.position <= position);
      const whole = before.filter((each) => isWhole(each) && isAfterStart(journal, each.position));
      const canOpen = whole.length > 0 || isAfterStart(journal, 0);

      if (!canOpen && rules.has("nobody goes back to where the canvas cannot open")) {
        return [];
      }

      const snapshots = rules.has("going back takes away every later snapshot")
        ? journal.snapshots.filter((each) => each.position <= position)
        : journal.snapshots;

      const damage = { count: 0, needed: Math.min(2, Math.max(1, whole.length)) };

      return [
        {
          name: `the operator takes the canvas back to ${position}`,
          next: withStory(
            withJournal(spend(state, "goBack"), {
              history: journal.history + 1,
              log: journal.log.slice(0, position),
              snapshots,
            }),
            { damage },
          ),
        },
      ];
    },
  );
};
