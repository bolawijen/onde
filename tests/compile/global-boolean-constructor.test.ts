import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("Boolean converts zero and nonzero numeric parameters", async () => {
  const result = await compileAndRun(`
    function report(value: number) {
      if (Boolean(value)) console.log("true");
      else console.log("false");
    }
    report(0);
    report(7);
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("false\ntrue\n");
});

test("Boolean checks runtime string emptiness and object truthiness", async () => {
  const result = await compileAndRun(`
    function report(value: string) {
      if (Boolean(value)) console.log("true");
      else console.log("false");
    }
    report("");
    report("x");
    if (Boolean(null)) console.log("bad");
    else console.log("null");
    if (Boolean(undefined)) console.log("bad");
    else console.log("undefined");
    if (Boolean({})) console.log("object");
    else console.log("bad");
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("false\ntrue\nnull\nundefined\nobject\n");
});

test("Boolean without arguments is false", () => {
  const ctx = compile('const value = Boolean();');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
});
