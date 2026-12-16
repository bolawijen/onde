import { expect, test } from "bun:test";
import { compile } from "../harness";

test("source compiler generates code for switch cases and default", () => {
  const ctx = compile(`
    let value = 2;
    switch (value) {
      case 1: value = 10; break;
      case 2: value = 20; break;
      default: value = 30;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source compiler preserves fallthrough and empty clauses", () => {
  const ctx = compile(`
    let value = 1;
    switch (value) {
      case 1:
      case 2: value = 3;
      default: value = 4;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source switch reports a condition it cannot evaluate", () => {
  const ctx = compile("switch (state.ready) { case 1: break; }");

  expect(Array.from(ctx.warnings).some((warning) => warning.includes("cannot be lowered"))).toBe(true);
});
