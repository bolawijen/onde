import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("shorthand captures each call's own parameter and computed local", async () => {
  const result = await compileAndRun(`
    function receiver(id: number) {
      const length = id + 5;
      return { id, length };
    }
    const a = receiver(12);
    const b = receiver(37);
    if (a.id !== 12 || a.length !== 17) process.exit(1);
    if (b.id !== 37 || b.length !== 42) process.exit(2);
  `);
  expect(result.exitCode).toBe(0);
});

test("nested shorthand and spreads honor overrides and snapshot the binding", async () => {
  const result = await compileAndRun(`
    let x = 13;
    const y = 7;
    const a = { nested: { x, y }, ...{ x }, x: 3 };
    const b = { x: 1, x, };
    x = 99;
    if (a.nested.x !== 13 || a.nested.y !== 7 || a.x !== 3 || b.x !== 13) process.exit(1);
  `);
  expect(result.exitCode).toBe(0);
});

test("shorthand requires an identifier with a binding", () => {
  expect(() => compile("let a = { missing };")).toThrow("unresolved shorthand");
  expect(() => compile('let a = { "bad" };')).toThrow("expected ':'");
});
