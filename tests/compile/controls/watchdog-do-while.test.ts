import { expect, test } from "bun:test";
import { runInfiniteSource } from "../../support/run-watchdog";

test("do-while forever exits when the shared loop budget is exhausted", async () => {
  expect(await runInfiniteSource("do ; while (true);")).toBe(124);
}, 15000);
