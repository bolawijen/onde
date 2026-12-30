import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { compileStage0, parseStage0 } from "../support/stage0";

test("Stage0 uses shared codegen for numeric arithmetic", async () => {
  const ctx = await compileStage0("let value = 1 + 2;");
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 uses shared codegen for a function call and return", async () => {
  const ctx = await compileStage0("function add(a: number, b: number) { return a + b; } add(1, 2);");
  expect(ctx.funcIdentifierIndexes.length).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Stage0 parser preserves if statements with comparison conditions", () => {
  const file = parseStage0("if (left < right) { const value = 1; }");
  const statement = file.statements[0] as ts.IfStatement;
  expect(statement.kind).toBe(ts.SyntaxKind.IfStatement);
  expect((statement.expression as ts.BinaryExpression).operatorToken.kind).toBe(ts.SyntaxKind.LessThanToken);
});

test("Stage0 resolves console.log through the shared global codegen", async () => {
  const ctx = await compileStage0('console.log("stage0 shared");');
  const instructions = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  let writesToStdout = false;
  for (let index = 0; index + 4 < instructions.length; index++) {
    if (instructions[index] === 0xb8 && instructions[index + 1] === 1 &&
        instructions[index + 2] === 0 && instructions[index + 3] === 0 &&
        instructions[index + 4] === 0) {
      writesToStdout = true;
      break;
    }
  }
  expect(writesToStdout).toBe(true);
});
