import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("typeof classifies primitive literals", async () => {
  const result = await compileAndRun(`
if (typeof 1 === "number") console.log(1);
if (typeof "x" === "string") console.log(2);
if (typeof true === "boolean") console.log(3);
if (typeof null === "object") console.log(4);
if (typeof undefined === "undefined") console.log(5);
`);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n2\n3\n4\n5\n");
});

test("typeof classifies typed parameters and known primitive bindings", () => {
  const ctx = compile(`
    function classify(text: string, count: number, enabled: boolean) {
      if (typeof text === "string") return 1;
      if (typeof count === "number") return 2;
      if (typeof enabled === "boolean") return 3;
    }
    const value = 9;
    if (typeof value === "number") console.log(4);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
