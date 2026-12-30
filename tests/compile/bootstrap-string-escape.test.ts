import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { decodeSourceString } from "../../node_modules/codegen/tables";
import { compileAndRun } from "../harness";

test("source escapes preserve literal spans, Unicode and line continuations", () => {
  expect(decodeSourceString("ø\\x41/\\u0042/\\u{1f600}界")).toBe("øA/B/😀界");
  expect(decodeSourceString("start\\\r\nend")).toBe("startend");
  expect(decodeSourceString("\\0\\b\\f\\n\\r\\t\\v\\\\")).toBe("\0\b\f\n\r\t\v\\");
  for (const invalid of ["\\x4", "\\u{}", "\\u{F", "\\xgg", "\\q", "\\"])
    expect(() => decodeSourceString(invalid)).toThrow(SyntaxError);
  expect(() => decodeSourceString("\\u{110000}")).toThrow(RangeError);
});

test("the seed compiles and executes the source decoder itself", async () => {
  const decoder = readFileSync(new URL("../../node_modules/codegen/string-escape.ts", import.meta.url), "utf8");
  const program = decoder + '\nconsole.log(decodeSourceString("a\\\\nb\\\\tq"));' +
    '\nconsole.log(decodeSourceString("ab\\\\x41\\\\u0042\\\\u{1f600}d"));';
  const result = await compileAndRun(program);
  expect(result).toEqual({ exitCode: 0, stdout: "a\nb\tq\nabAB😀d\n", stderr: "" });
});

test("boolean defaults apply only to omitted arguments", async () => {
  const result = await compileAndRun(`
    function choose(a = false, b = true) {
      if (a) return 2;
      if (b) return 3;
      return 4;
    }
    console.log(choose());
    console.log(choose(true));
    console.log(choose(false, false));
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "3\n2\n4\n", stderr: "" });
});
