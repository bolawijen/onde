import { expect, test } from "bun:test";
import { bootstrapThread } from "../../node_modules/compiler/thread";

test("bootstrap Thread shim runs once and resolves asyncJoin with callback result", async () => {
  const calls: number[] = [];
  const thread = bootstrapThread((left: number, right: number) => {
    calls.push(left + right);
    return left + right;
  }, 19, 23);

  const joined = thread.asyncJoin();
  expect(thread.asyncJoin()).toBe(joined);
  expect(calls).toEqual([]);
  await expect(joined).resolves.toBe(42);
  expect(calls).toEqual([42]);
});
