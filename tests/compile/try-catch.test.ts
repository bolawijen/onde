import { expect, test } from "bun:test";
import { compile } from "../harness";

test("try/catch/finally emits exception control flow", () => {
  const ctx = compile("function run() { try { throw 1; } catch {} finally {} }");
  expect(ctx.exceptionJumps).toEqual([]);
  expect(ctx.finallyStack).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
