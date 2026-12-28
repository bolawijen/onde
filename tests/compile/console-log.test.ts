import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../node_modules/compiler";
import { createContext } from "../../node_modules/codegen/context";
import { resolveMember } from "../../node_modules/compiler/plugin";
import { resolveGlobalMember } from "../../node_modules/global/index";
import { compileAndRun } from "../harness";

test("console.log prints a numeric literal", async () => {
  const result = await compileAndRun("console.log(7);");
  expect(result).toEqual({ exitCode: 0, stdout: "7\n", stderr: "" });
});

test("console.log prints multiple numeric literals", async () => {
  const result = await compileAndRun("console.log(7, 8);");
  expect(result).toEqual({ exitCode: 0, stdout: "7 8\n", stderr: "" });
});

test("console.log still prints a string literal", async () => {
  const result = await compileAndRun('console.log("hello");');
  expect(result).toEqual({ exitCode: 0, stdout: "hello\n", stderr: "" });
});

test("console.error writes to stderr", async () => {
  const result = await compileAndRun('console.error("failure");');
  expect(result).toEqual({ exitCode: 0, stdout: "", stderr: "failure\n" });
});

test("registered dispatch accepts a nested receiver path without AST intermediates", () => {
  const ctx = createContext();
  let called = false;
  ctx.modules = [["outer.inner"], ["object"], [0], [1], ["run"], [() => { called = true; return 23; }]];

  const member = resolveMember("outer.inner", "run", ctx);
  expect(member).toBeFunction();
  expect(member?.(0, ctx)).toBe(23);
  expect(called).toBe(true);
});

test("selfhost console.log resolves through the global registry, not context modules", () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-console-selfhost-"));
  try {
    const sourcePath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");
    writeFileSync(sourcePath, 'console.log("selfhost");');

    const context = build(sourcePath, outputPath);

    expect(context.objectLayouts).toEqual([]);
    expect(context.builtins).toEqual([]);
    expect(resolveGlobalMember("console", "log")).toBeFunction();
    expect(resolveGlobalMember("console", "error")).toBeFunction();
    expect(resolveMember("console", "log", context)).toBeUndefined();
    expect(context.modules[0]).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
