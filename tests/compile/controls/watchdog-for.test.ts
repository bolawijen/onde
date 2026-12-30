import { expect, test } from "bun:test";
import { runInfiniteSource } from "../../support/run-watchdog";

test("for forever exits when the shared loop budget is exhausted", async () => {
  expect(await runInfiniteSource("for (;;);")).toBe(124);
}, 15000);
