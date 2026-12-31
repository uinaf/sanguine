import { expect, test, vi } from "vite-plus/test";
import { asks, edit, set, undoRun } from "../../../packages/core/test/words.ts";
import { watchGrants } from "../src/grants.ts";

const agent = edit("B2/b", "bot 2/ann", [set("a", "x", 1)]);
const undo = asks("A1/a", "ann", undoRun(2));
const person = edit("A2/b", "ann", [set("a", "x", 1)]);
const request = { grab: 1, objectIds: ["a"], over: false };

for (const order of ["ab", "ba"]) {
  test.each([7004, 7005])(
    `the judge takes both grants in order ${order} at %i or neither`,
    (at) => {
      let time = 3005;
      const fail = vi.fn();
      const ledger = watchGrants({ now: () => time, fail });

      for (const id of order) {
        ledger.granted({}, id, { ...request, objectIds: [id] }, 3750);
      }

      time = at;
      ledger.opening([agent]);
      time = 7006;
      ledger.check(at === 7004 ? ["a", "b"] : []);
      expect(fail).not.toHaveBeenCalled();
      ledger.closed();
      time = 7006;
      ledger.opening([agent]);
      ledger.check(["a"]);
      expect(fail).toHaveBeenCalledWith("wrong holds at group opening", expect.any(String));
    },
  );
}

test("a release waits for the earlier work alone, even after expiry", () => {
  let time = 0;
  const fail = vi.fn();
  const ledger = watchGrants({ now: () => time, fail });
  const connection = {};
  ledger.granted(connection, "A", request, 3750);
  const finish = ledger.began("A");
  ledger.released(connection);
  time = 5000;
  ledger.opening([undo]);
  finish();
  ledger.began("A");
  ledger.check(["a"]);
  ledger.closed();
  ledger.opening([undo]);
  ledger.check([]);
  expect(fail).not.toHaveBeenCalled();
});

test("a grant during undo can renew a live grant, but cannot start a new one", () => {
  const fail = vi.fn();
  const ledger = watchGrants({ now: () => 0, fail });
  const connection = {};
  ledger.granted(connection, "A", request, 3750);
  ledger.opening([person, undo]);
  ledger.check(["a"]);
  ledger.granted(connection, "A", request, 3750);
  expect(fail).not.toHaveBeenCalled();
  ledger.granted({}, "B", request, 3750);
  expect(fail).toHaveBeenCalledWith("granted what nobody asked for", expect.stringContaining("H2"));
  ledger.tookOnly([person]);
  ledger.granted({}, "C", request, 3750);
  expect(fail).toHaveBeenCalledTimes(1);
});
