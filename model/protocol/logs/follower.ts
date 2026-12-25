import { slip } from "./change.ts";
import type { Steps } from "./change.ts";
import type { Copy, Follower, Rules, State } from "./state.ts";

/** Something that reads the artifact without owning the canvas, and does something once for each entry. */
export const followerSteps = (rules: Rules, state: State): Steps => {
  const { oldCopy } = state.story;

  if (!rules.hasFollower) {
    return [];
  }

  return [
    ...follows(rules, state, state.journal, true, "the follower reads"),
    ...(rules.oldReads === "follower" && oldCopy
      ? follows(rules, state, oldCopy, false, "the follower reads an older copy")
      : []),
  ];
};

const follows = (
  rules: Rules,
  state: State,
  copy: Copy,
  isNewest: boolean,
  name: string,
): Steps => {
  const { follower } = state;
  const isChecked = follower.position === 0 || rules.has("every part of a read is checked");
  const checks = isChecked && rules.has("a read checks the history");
  const isRestored = checks && !follower.hasChecked && copy.history !== follower.history;

  if (isRestored) {
    return copy.earlier.includes(follower.history) ||
      !rules.has("a follower believes in a restore only when it knows its own history")
      ? [{ name: `${name} and hears of a restore`, next: startAgain(state, copy.history) }]
      : [];
  }

  if (checks && !rules.has("a read is one snapshot") && !follower.hasChecked) {
    return isNewest
      ? [
          {
            name: "the follower's read checks the history",
            next: { ...state, follower: { ...follower, hasChecked: true } },
          },
        ]
      : [];
  }

  const next = listen(rules, follower, copy);

  return next === follower ? [] : [{ name, next: { ...state, follower: next } }];
};

const startAgain = (state: State, history: number): State => {
  const next: State = {
    ...state,
    follower: { history, position: 0, heard: [], hasChecked: false },
  };

  return history < state.follower.history
    ? slip(next, "a follower goes back to an older history")
    : next;
};

const listen = (rules: Rules, follower: Follower, { logs: { page } }: Copy): Follower => {
  const { position, heard, hasChecked } = follower;

  if (page.length < position && !rules.has("a follower keeps its position when a head is lower")) {
    return { ...follower, position: page.length, hasChecked: false };
  }

  const [entry] = page.slice(position);

  if (entry) {
    return { ...follower, position: position + 1, heard: [...heard, entry], hasChecked: false };
  }

  return hasChecked ? { ...follower, hasChecked: false } : follower;
};
