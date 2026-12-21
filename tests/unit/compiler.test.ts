import { expect, test } from "bun:test";
import { build } from "../../node_modules/compiler";
import { configureBuildContext, createContext } from "../../node_modules/codegen/context";
import type { PluginModuleTable } from "../../node_modules/codegen/context";

const buildWithUnknownArguments = build as unknown as (
  sourcePath: unknown,
  outputPath: unknown,
) => unknown;

test("compiler build rejects empty and non-string input paths before initialization", () => {
  expect(() => buildWithUnknownArguments("", "out")).toThrow("build requires an input source path");
  expect(() => buildWithUnknownArguments(undefined, "out")).toThrow("build requires an input source path");
});

test("compiler build rejects empty and non-string output paths before initialization", () => {
  expect(() => buildWithUnknownArguments("input.ts", "")).toThrow("build requires an output path");
  expect(() => buildWithUnknownArguments("input.ts", 42)).toThrow("build requires an output path");
});

test("build context configuration installs normalized plugin module tables", () => {
  const ctx = createContext();
  const pluginModules: PluginModuleTable = [
    ["test"], ["function"], [0], [1], ["run"], [(_args, _context) => 0],
  ];
  configureBuildContext(ctx, pluginModules);
  expect(ctx.deferPluginErrors).toBe(true);
  expect(ctx.modules).toBe(pluginModules);
});

test("build context configuration preserves the empty plugin table by default", () => {
  const ctx = createContext();
  configureBuildContext(ctx);
  expect(ctx.deferPluginErrors).toBe(true);
  expect(ctx.modules).toEqual([[], [], [], [], [], []]);
});
