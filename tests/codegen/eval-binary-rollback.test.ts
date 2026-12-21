import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { expr } from "../../node_modules/codegen/eval";
import { writeIntern, writeNameLocation } from "../../node_modules/codegen/name";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

function logicalNode(source: string, operator: number) {
  const table = parse(source);
  const index = table.kinds.findIndex((kind, node) =>
    kind === SyntaxKind.BinaryExpression && table.operatorKinds[node] === operator,
  );
  expect(index).toBeGreaterThanOrEqual(0);
  return { table, index };
}

function runtimeStringContext() {
  const ctx = createContext();
  const id = writeIntern("value", ctx);
  writeNameLocation(id, ctx);
  ctx.runtimeStringVars[id] = 1;
  return ctx;
}

test("failed logical AND rolls back left and branch instructions", () => {
  const { table, index } = logicalNode("value && new UnknownConstructor();", SyntaxKind.AmpersandAmpersandToken);
  const ctx = runtimeStringContext();

  expect(expr(0, table, ctx, index)).toBe(false);
  expect(ctx.instructs.length).toBe(0);
});

test("failed logical OR rolls back left and branch instructions", () => {
  const { table, index } = logicalNode("value || new UnknownConstructor();", SyntaxKind.BarBarToken);
  const ctx = runtimeStringContext();

  expect(expr(0, table, ctx, index)).toBe(false);
  expect(ctx.instructs.length).toBe(0);
});

test("failed nullish coalescing rolls back left and fallback instructions", () => {
  const { table, index } = logicalNode("value ?? new UnknownConstructor();", SyntaxKind.QuestionQuestionToken);
  const ctx = runtimeStringContext();

  expect(expr(0, table, ctx, index)).toBe(false);
  expect(ctx.instructs.length).toBe(0);
});
