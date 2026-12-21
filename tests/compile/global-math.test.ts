import { expect, test } from "bun:test";
import { compile } from "../harness";

test("global Math.max source-table calls use the global implementation", () => {
  const ctx = compile("const best = Math.max(1.25, 2.5);");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
