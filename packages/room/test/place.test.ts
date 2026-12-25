import { expect, test } from "vite-plus/test";

import { newPlace } from "../src/place.ts";
import { settle } from "./harness.ts";

function newLine() {
  const place = newPlace();
  const entered: Array<string> = [];

  const comes = (name: string) => {
    const stop = new AbortController();

    const letGo = place.take(stop.signal).then((free) => {
      if (free !== undefined) {
        entered.push(name);
      }

      return free;
    });

    return { stop: () => stop.abort(), leaves: async () => (await letGo)?.() };
  };

  return { entered, comes };
}

test("the canvas that waits longest is next, and only one has the place", async () => {
  const { entered, comes } = newLine();
  const [first, second, third] = [comes("first"), comes("second"), comes("third")];

  await settle();
  expect(entered).toEqual(["first"]);
  await first.leaves();
  comes("fourth");
  await settle();
  expect(entered).toEqual(["first", "second"]);
  await second.leaves();
  await settle();
  await third.leaves();
  await settle();
  expect(entered).toEqual(["first", "second", "third", "fourth"]);
});

test("a canvas that closes gives the place back at once, also while it waits, and only once", async () => {
  const { entered, comes } = newLine();
  const first = comes("first");
  const second = comes("second");

  comes("third");
  comes("fourth");
  second.stop();
  await settle();
  first.stop();
  await first.leaves();
  await settle();
  expect(entered).toEqual(["first", "third"]);
});

test("a canvas that closes in the moment when its turn comes passes the place on", async () => {
  const { entered, comes } = newLine();
  const first = comes("first");
  const second = comes("second");

  comes("third");
  await settle();
  void first.leaves();
  first.stop();
  second.stop();
  await settle();
  expect(entered).toEqual(["first", "third"]);
});
