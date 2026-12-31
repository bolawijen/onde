import { expect, test } from "bun:test";
import {
  STAGE0_ARGUMENT_ERROR, STAGE0_USAGE, stage0Targets, validateStage0Args,
} from "../../stage0/entry";

test("Stage0 bootstrap runs without arguments", () => {
  expect(() => validateStage0Args([])).not.toThrow();
  expect(STAGE0_USAGE).toBe("Usage: stage0 (no arguments)");
});

test("Stage0 is locked to the Onde compiler entry and bin output", () => {
  expect(stage0Targets("/repo")).toEqual({
    inputPath: "/repo/node_modules/onde/index.ts",
    outputPath: "/repo/bin/onde",
  });
});

test("Stage0 rejects an application source argument", () => {
  expect(() => validateStage0Args(["tests/app.ts"])).toThrow(STAGE0_ARGUMENT_ERROR);
});

test("Stage0 rejects custom output arguments", () => {
  expect(() => validateStage0Args(["-o", "program"])).toThrow(STAGE0_ARGUMENT_ERROR);
});

test("Stage0 rejects positional source and output paths", () => {
  expect(() => validateStage0Args(["tests/app.ts", "program"])).toThrow(STAGE0_ARGUMENT_ERROR);
});

test("Stage0 rejects all options, including help", () => {
  expect(() => validateStage0Args(["--help"])).toThrow(STAGE0_ARGUMENT_ERROR);
  expect(() => validateStage0Args(["--legacy"])).toThrow(STAGE0_ARGUMENT_ERROR);
});
