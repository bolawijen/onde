import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";

test("Stage0 AST traversal reaches nested parenthesized expressions", () => {
  const file = parseStage0("const value = " + "(".repeat(32) + "1" + ")".repeat(32) + ";");
  const pending: ts.Node[] = [file];
  let depth = 0;
  while (pending.length) {
    const node = pending.pop()!;
    if (node.kind === ts.SyntaxKind.ParenthesizedExpression) depth++;
    ts.forEachChild(node, child => { pending.push(child); });
  }
  expect(depth).toBe(32);
});

test("Stage0 AST traversal keeps function declarations source ordered", () => {
  const file = parseStage0(
    "function first(value) { return value; } function second(left, right) { return left + right; }",
  );
  const functions = file.statements.filter(ts.isFunctionDeclaration);
  expect(functions).toHaveLength(2);
  expect(functions[0].name && ts.idText(functions[0].name)).toBe("first");
  expect(functions[1].name && ts.idText(functions[1].name)).toBe("second");
  expect(functions[0].parameters).toHaveLength(1);
  expect(functions[1].parameters).toHaveLength(2);
});
