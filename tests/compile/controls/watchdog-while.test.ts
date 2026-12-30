import { expect, test } from "bun:test";
import { runInfiniteSource } from "../../support/run-watchdog";

test("while forever exits when the shared loop budget is exhausted", async () => {
  expect(await runInfiniteSource("while (true);")).toBe(124);
}, 15000);
