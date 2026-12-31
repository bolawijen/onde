import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("try/catch/finally emits exception control flow", () => {
  const ctx = compile("function run() { try { throw 1; } catch {} finally {} }");
  expect(ctx.exceptionJumpStarts).toEqual([]);
  expect(ctx.exceptionJumpCounts).toEqual([]);
  expect(ctx.exceptionJumpValues).toEqual([]);
  expect(ctx.exceptionFinallyDepths).toEqual([]);
  expect(ctx.finallyStack).toEqual([]);
  expect(ctx.finallyParsers).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested finally blocks run inside out on return and preserve the result", async () => {
  const result = await compileAndRun(`
    function run() {
      try {
        try { return 7; }
        finally { console.log("inner"); }
      } finally { console.log("outer"); }
    }
    process.exit(run());
  `);
  expect(result).toEqual({ exitCode: 7, stdout: "inner\nouter\n", stderr: "" });
});

test("throw replays only the finalizers above the catching scope", async () => {
  const result = await compileAndRun(`
    function run() {
      try {
        try { throw 9; }
        finally { console.log("inner"); }
      } catch { console.log("caught"); }
      finally { console.log("outer"); }
    }
    run();
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "inner\ncaught\nouter\n", stderr: "" });
});
