import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("array length assignment survives a call and clears truncated slots on growth", async () => {
  const result = await compileAndRun(`
    function limit() { return 1; }
    const rows = [10, 20, 30];
    rows.length = limit();
    console.log(rows.length);
    rows.length = 3;
    console.log(rows[0]); console.log(rows[1]); console.log(rows[2]);
    rows.length = 0;
    rows.push(55);
    console.log(rows.length);
    console.log(rows[0]);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n10\n0\n0\n1\n55\n");
});

test("a length outside native array capacity fails before any write", async () => {
  for (const size of [-1, 100000000]) {
    const result = await compileAndRun(`const rows = []; rows.length = ${size};`);
    expect(result.exitCode).toBe(1);
  }
});

test("compiler jump columns accept nested assignments, updates and truncation", () => {
  const ctx = compile(`
    function key() { return 0; }
    function update(ctx: CompileContext, count: number) {
      ctx.exceptionJumpCounts[key()] = key();
      const prior = ctx.exceptionJumpCounts[key()]++;
      ctx.exceptionJumpCounts[key()]--;
      ctx.exceptionJumpCounts.length = count;
      return prior;
    }
  `);
  expect(ctx.warningMessages).toEqual([]);
  expect(ctx.callFuncs.length).toBe(4);
});
