import { expect, test } from "bun:test";
import { parseStage0Args, STAGE0_USAGE } from "../../stage0/args";

test("Stage0 requires exactly one input path", () => {
  expect(() => parseStage0Args([])).toThrow(STAGE0_USAGE);
  expect(parseStage0Args(["source.ts"])).toEqual({
    inputPath: "source.ts",
    outputPath: "out",
    legacy: false,
  });
});

test("Stage0 accepts -o before or after the input path", () => {
  expect(parseStage0Args(["source.ts", "-o", "program"])).toEqual({
    inputPath: "source.ts",
    outputPath: "program",
    legacy: false,
  });
  expect(parseStage0Args(["-o", "program", "source.ts"])).toEqual({
    inputPath: "source.ts",
    outputPath: "program",
    legacy: false,
  });
});

test("Stage0 retains positional output compatibility", () => {
  expect(parseStage0Args(["source.ts", "program"])).toEqual({
    inputPath: "source.ts",
    outputPath: "program",
    legacy: false,
  });
});

test("Stage0 accepts legacy mode independently of argument order", () => {
  expect(parseStage0Args(["--legacy", "source.ts", "-o", "program"])).toEqual({
    inputPath: "source.ts",
    outputPath: "program",
    legacy: true,
  });
  expect(parseStage0Args(["-o", "program", "source.ts", "--legacy"])).toEqual({
    inputPath: "source.ts",
    outputPath: "program",
    legacy: true,
  });
});

test("Stage0 rejects missing and duplicate output arguments", () => {
  expect(() => parseStage0Args(["source.ts", "-o"])).toThrow('"-o" requires an output path');
  expect(() => parseStage0Args(["source.ts", "-o", "one", "--output", "two"]))
    .toThrow("output may only be specified once");
  expect(() => parseStage0Args(["source.ts", "positional", "-o", "named"]))
    .toThrow("do not combine positional output with");
});

test("Stage0 rejects extra positional paths rather than silently ignoring them", () => {
  expect(() => parseStage0Args(["first.ts", "second.ts", "third.ts"]))
    .toThrow('unexpected positional argument "third.ts"');
});

test("Stage0 supports paths beginning with a dash after --", () => {
  expect(parseStage0Args(["--", "-source.ts", "-program"])).toEqual({
    inputPath: "-source.ts",
    outputPath: "-program",
    legacy: false,
  });
});
