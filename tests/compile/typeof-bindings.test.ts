import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

function compiledText(source: string): string {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  return new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
}

test("typeof initialized undefined binding returns undefined", () => {
  expect(compiledText("const value = undefined; const kind = typeof value;")).toContain("undefined");
});

test("typeof initialized null binding returns object", () => {
  expect(compiledText("const value = null; const kind = typeof value;")).toContain("object");
});

test("typeof uninitialized binding returns undefined", () => {
  expect(compiledText("let value; const kind = typeof value;")).toContain("undefined");
});

test("typeof binding after assignment to undefined returns undefined", () => {
  expect(compiledText("let value = null; value = undefined; const kind = typeof value;")).toContain("undefined");
});

test("typeof binding after assignment to null returns object", () => {
  expect(compiledText("let value = undefined; value = null; const kind = typeof value;")).toContain("object");
});

test("typeof a union parameter distinguishes equal machine words across a nested call", async () => {
  const result = await compileAndRun(`
    function nested(value: number) { return value + 1; }
    function inspect(value: string | number | boolean | null | undefined) {
      nested(3);
      console.log(typeof value);
    }
    inspect(false);
    inspect(0);
    inspect(null);
    inspect(undefined);
    inspect(Bun.argv[2]);
  `, { args: ["test"] });
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("boolean\nnumber\nobject\nundefined\nstring\n");
});

test("typeof reads the correct tag for a stack argument and a forward call", async () => {
  const result = await compileAndRun(`
    show(1, 2, 3, 4, 5, 6, "last");
    function show(a, b, c, d, e, f, last) {
      if (typeof last !== "string") process.exit(3);
      console.log(typeof a);
    }
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("number\n");
});

test("string union parameters compare by content and keep dynamic typeof", async () => {
  const result = await compileAndRun(`
    function check(name: string | undefined) {
      if (name === "Uint8Array" || name === "Int8Array") console.log("typed");
      if (name === "") console.log("empty");
      if (name === undefined) console.log("missing");
      console.log(typeof name);
    }
    check(Bun.argv[2]);
    check("");
    check(undefined);
  `, { args: ["Int8Array"] });
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("typed\nstring\nempty\nstring\nmissing\nundefined\n");
});
