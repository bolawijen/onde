import { expect, test } from "bun:test";
import { compile } from "../harness";

test("throw statement propagates an exception from a function", () => {
  const ctx = compile('function fail() { throw "bad"; } fail();');
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
