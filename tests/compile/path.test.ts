import { expect, test } from "bun:test";
import { compile as compileNative, compileAndRun } from "../harness";
import { dirname as pathPluginDirname } from "../../node_modules/global/path";
import { resolveGlobalMember } from "../../node_modules/codegen/global-modules";
import { SYS_GETCWD } from "../../node_modules/codegen/syscall";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { writeIntern } from "../../node_modules/codegen/name";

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
  const context = createContext();
  context.currentParseContext = createParseContext(new Bytes());
  const dirname = resolveGlobalMember(writeIntern("path", context), writeIntern("dirname", context), context);
  expect(dirname).toBe(pathPluginDirname);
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

test("native resolver keeps live arguments and normalizes importer-relative components", async () => {
  const result = await compileAndRun(`
    import { resolve, join, dirname, extname } from "path";
    function prior() { const extension = 7; return extension; }
    function locate(importer: string, specifier: string) {
      const extension = specifier.endsWith("/") ? "" : extname(importer);
      if (extension !== "" && extension !== ".ts") process.exit(2);
      const directory = dirname(importer);
      const base = resolve(importer, "..", specifier);
      const file = join(base, "index.ts");
      console.log(extension); console.log(directory);
      console.log(base); console.log(file);
    }
    locate("/tmp/one/entry.ts", "./two/../sibling");
    locate("/tmp/one/entry.ts", "/other//dir/");
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe(".ts\n/tmp/one\n/tmp/one/sibling\n/tmp/one/sibling/index.ts\n" +
    "\n/tmp/one\n/other/dir\n/other/dir/index.ts\n");
});
