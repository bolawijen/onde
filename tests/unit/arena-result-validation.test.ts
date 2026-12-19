import { expect, test } from "bun:test";
import {
  arenaRunSource, expectedResultExitCode, expectedResultStdout,
} from "../../arena/result-validation";

const source = "const result = value.includes(\"compiler\");";

test("validation reports the computed value without embedding an assertion", () => {
  const generated = arenaRunSource(source, "boolean", "validation");

  expect(generated).toBe(source + "\nconsole.log(result);\n");
  expect(generated).not.toContain("process.exit(");
  expect(generated).not.toContain("!==");
});

test("number and string validation report results through stdout", () => {
  expect(arenaRunSource("const result = 42;", "number", "validation"))
    .toBe("const result = 42;\nconsole.log(result);\n");
  expect(arenaRunSource("const result = \"onde\";", "string", "validation"))
    .toBe("const result = \"onde\";\nconsole.log(result);\n");
});

test("benchmark builds preserve the original case source", () => {
  for (const resultType of ["number", "boolean", "string"] as const)
    expect(arenaRunSource(source, resultType, "benchmark")).toBe(source);
});

test("direct cases preserve their source in validation and benchmark", () => {
  expect(arenaRunSource(source, "direct", "validation")).toBe(source);
  expect(arenaRunSource(source, "direct", "benchmark")).toBe(source);
});

test("computed results exit normally while direct cases keep their expected status", () => {
  expect(expectedResultExitCode("number", 42)).toBe(0);
  expect(expectedResultExitCode("boolean", 1)).toBe(0);
  expect(expectedResultExitCode("string", 10)).toBe(0);
  expect(expectedResultExitCode("direct", 7)).toBe(7);
});

test("validation compares captured output with the expected result", () => {
  expect(expectedResultStdout("validation", "number", "42\n")).toBe("42\n");
  expect(expectedResultStdout("validation", "boolean", "true\n")).toBe("1\n");
  expect(expectedResultStdout("validation", "boolean", "false\n")).toBe("0\n");
  expect(expectedResultStdout("validation", "string", "hello onde\n")).toBe("hello onde\n");
});

test("benchmark ignores computed-value output while direct cases retain exact output", () => {
  expect(expectedResultStdout("benchmark", "number", "42\n")).toBe("");
  expect(expectedResultStdout("benchmark", "boolean", "true\n")).toBe("");
  expect(expectedResultStdout("benchmark", "string", "hello onde\n")).toBe("");
  expect(expectedResultStdout("benchmark", "direct", "hello, world\n")).toBe("hello, world\n");
});
