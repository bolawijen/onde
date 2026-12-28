import { expect, test } from "bun:test";
import { moduleDefinitions } from "../../node_modules/global/index";
import { loadModules } from "../../node_modules/compiler/plugin";

const apiModules = loadModules(moduleDefinitions);
import { generate } from "../../node_modules/codegen";
import { createContext } from "../../node_modules/codegen/context";
import { dirname as pathPluginDirname } from "../../node_modules/global/path";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { SYS_GETCWD } from "../../node_modules/codegen/syscall";

function compileNative(source: string) {
  const ctx = createContext();
  ctx.modules = apiModules;
  return generate(parse(toBytes(source)), ctx);
}

test("source path.resolve is registered and lowers a relative runtime path", () => {
  const ctx = compileNative(`
    import { resolve as pathResolve } from "path";
    const entry = pathResolve(Bun.argv[2]);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  // mmap output storage and getcwd prefixing are part of relative resolution.
  expect(code.some((_, index) => code[index] === 0xb8 && code[index + 1] === 0x09)).toBe(true);
  expect(code.some((_, index) => code[index] === 0xb8 && code[index + 1] === 0x4f)).toBe(true);
});

test("source path.resolve accepts an absolute literal path", () => {
  const ctx = compileNative(`
    import { resolve } from "path";
    const entry = resolve("/tmp/onde-entry.ts");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source path.resolve accepts multiple path arguments", () => {
  const ctx = compileNative(`
    import { resolve } from "path";
    const entry = resolve("src", "plugins", "path.ts");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source path.resolve lowers importer-relative resolution with a runtime specifier", () => {
  const ctx = compileNative(`
    import { resolve as pathResolve } from "path";
    function resolveImport(importerPath: string, specifier: string) {
      return pathResolve(importerPath, "..", specifier);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("path.resolve lowers a function parameter after runtime string guards", () => {
  const ctx = compileNative(`
    import { resolve as pathResolve } from "path";
    function build(sourcePath: string, out: string) {
      if (typeof sourcePath !== "string") throw new TypeError("invalid input");
      if (sourcePath === "") throw new TypeError("invalid input");
      if (typeof out !== "string") throw new TypeError("invalid output");
      if (out === "") throw new TypeError("invalid output");
      const entryId = pathResolve(sourcePath);
      return entryId;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("module resolver uses dirname from the registered path plugin", () => {
  const modules = apiModules;
  const specifiers = modules[0];
  const moduleIndex = specifiers.indexOf("path");
  expect(moduleIndex).toBeGreaterThanOrEqual(0);
  const memberStart = modules[2][moduleIndex];
  const memberCount = modules[3][moduleIndex];
  const memberNames = modules[4];
  const memberFunctions = modules[5];
  let dirnameIndex = -1;
  for (let index = 0; index < memberCount; index++) {
    if (memberNames[memberStart + index] === "dirname") {
      dirnameIndex = memberStart + index;
      break;
    }
  }
  expect(dirnameIndex).toBeGreaterThanOrEqual(memberStart);
  expect(memberFunctions[dirnameIndex]).toBe(pathPluginDirname);
});

test("source path.dirname lowers runtime importer paths", () => {
  const ctx = compileNative(`
    import { dirname as pathDirname } from "path";
    function parent(importerPath: string) {
      return pathDirname(importerPath);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source path.extname and join are registered for module resolution", () => {
  const ctx = compileNative(`
    import { dirname as pathDirname, extname as pathExtname, join as pathJoin, resolve as pathResolve } from "path";
    function candidate(importerPath: string, specifier: string) {
      const base = pathResolve(pathDirname(importerPath), specifier);
      const joined = pathJoin(base, "index.ts");
      return pathExtname(joined);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("path.resolve routes getcwd failures through the active exception handler", () => {
  const source = [
    'import { resolve } from "path";',
    "function resolveEntry() {",
    '  try { return resolve("."); }',
    "  catch (error) { return error; }",
    "}",
  ].join("\n");
  const ctx = compileNative(source);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.pluginErrors).toEqual([]);
  const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const getcwd = [0xb8, SYS_GETCWD, 0, 0, 0];
  let getcwdIndex = -1;
  for (let index = 0; index + getcwd.length <= code.length; index++) {
    if (getcwd.every((byte, offset) => code[index + offset] === byte)) {
      getcwdIndex = index;
      break;
    }
  }
  expect(getcwdIndex).toBeGreaterThanOrEqual(0);

  const errorCheck = [0x48, 0x81, 0xf8, 0x01, 0xf0, 0xff, 0xff, 0x0f, 0x82];
  let errorCheckIndex = -1;
  for (let index = getcwdIndex + getcwd.length; index + errorCheck.length <= code.length; index++) {
    if (errorCheck.every((byte, offset) => code[index + offset] === byte)) {
      errorCheckIndex = index;
      break;
    }
  }
  expect(errorCheckIndex).toBeGreaterThan(getcwdIndex);
});
