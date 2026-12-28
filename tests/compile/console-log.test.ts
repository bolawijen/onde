import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { resolveMember } from "../../node_modules/compiler/plugin";
import { compileAndRun } from "../harness";

test("console.log prints a numeric literal", async () => {
  const result = await compileAndRun("console.log(7);");
  expect(result).toEqual({ exitCode: 0, stdout: "7\n", stderr: "" });
});

test("console.log prints a numeric expression", async () => {
  const result = await compileAndRun("console.log(2 + 3);");
  expect(result).toEqual({ exitCode: 0, stdout: "5\n", stderr: "" });
});

test("console.log prints multiple numeric expressions", async () => {
  const result = await compileAndRun("console.log(2 + 3, 8);");
  expect(result).toEqual({ exitCode: 0, stdout: "5 8\n", stderr: "" });
});

test("console.log still prints a string literal", async () => {
  const result = await compileAndRun('console.log("hello");');
  expect(result).toEqual({ exitCode: 0, stdout: "hello\n", stderr: "" });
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
