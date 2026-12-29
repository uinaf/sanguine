import { expect, test } from "vite-plus/test";
import { saveNotice } from "./save.ts";

const clean: Parameters<typeof saveNotice>[0] = {
  you: { id: "Ann" },
  checked: "Ann",
  tabs: { areUnreadable: (person) => person === "Ben" },
  history: { now: "first", shown: "first" },
  state: { state: "saved", why: null, waiting: 0, hasUnreadable: false, isOlder: false },
  unresolved: [],
  untracked: undefined,
  pending: 0,
  confirmed: true,
};

test("only the checked owner sees Saved, and only for their own closed tabs", () => {
  expect(saveNotice(clean)).toEqual({ status: "Saved", problem: "" });
  expect(saveNotice({ ...clean, checked: undefined }).status).toBe("Checking edits…");
  expect(saveNotice({ ...clean, you: { id: "Ben" } }).problem).toContain("cannot read");
  expect(
    saveNotice({
      ...clean,
      you: null,
      tabs: {
        areUnreadable: () => {
          throw new Error("No owner yet");
        },
        areHidden: () => {
          throw new Error("No owner yet");
        },
      },
    }),
  ).toEqual({ status: "Checking edits…", problem: "" });
});

test("a confirmed edit never hides another problem", () => {
  const unresolved = [
    { message: "Nobody can tell if this was saved.", next: "Look first." },
    { message: "This was never sent.", next: "Check for newer work." },
  ];

  const notice = saveNotice({
    ...clean,
    tabs: { areHidden: () => true },
    state: { ...clean.state, why: "read_only", isOlder: true, hasUnreadable: true },
    pending: 1,
    unresolved,
  });

  expect(notice.status).toBe("Read only");
  expect(notice.problem).toContain("cannot read");
  expect(notice.problem).toContain("Cannot check closed tabs");
  expect(notice.problem).toContain("older drawing");
  expect(notice.problem).toContain("Saving…");

  for (const edit of unresolved) {
    expect(notice.problem).toContain(`${edit.message} ${edit.next}`);
  }
});

test("each blocker is enough by itself", () => {
  for (const change of [
    { tabs: { areHidden: () => true } },
    { history: { now: "restored", shown: "first" } },
    { state: { ...clean.state, isOlder: true } },
    { state: { ...clean.state, hasUnreadable: true } },
    { state: { ...clean.state, waiting: 1, state: "on_this_device" as const } },
    { pending: 1 },
    { untracked: "The device refused this edit." },
    { unresolved: [{ message: "Unknown outcome.", next: "Look first." }] },
  ]) {
    expect(saveNotice({ ...clean, ...change }).status).not.toBe("Saved");
  }
});
