import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "../../node_modules/compiler";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { resolveMember } from "../../node_modules/compiler/plugin";
import { resolveGlobalMember as resolveGlobalMemberById } from "../../node_modules/codegen/global-modules";
import { writeIntern } from "../../node_modules/codegen/name";
import { compileAndRun } from "../harness";


function testContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}

function globalMember(specifier: string, member: string, ctx = testContext()) {
  return resolveGlobalMemberById(writeIntern(specifier, ctx), writeIntern(member, ctx), ctx);
}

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
  const ctx = testContext();
  let called = false;
  ctx.modules = [["outer.inner"], ["object"], [0], [1], ["run"], [() => { called = true; return 23; }]];

  const member = resolveMember("outer.inner", "run", ctx);
  expect(member).toBeFunction();
  expect(member?.(0, ctx)).toBe(23);
  expect(called).toBe(true);
});

test("console.log resolves through the global registry", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-console-selfhost-"));
  try {
    const sourcePath = join(directory, "entry.ts");
    const outputPath = join(directory, "entry");
    writeFileSync(sourcePath, 'console.log("selfhost");');

    const context = await build(sourcePath, outputPath);

    expect(context.currentParseContext!.objectLayouts).toEqual([]);
    expect(context.builtins).toEqual([]);
    expect(globalMember("console", "log", context)).toBeFunction();
    expect(globalMember("console", "error", context)).toBeFunction();
    expect(resolveMember("console", "log", context)).toBeUndefined();
    expect(context.modules[0]).toEqual([]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
