import { operatorText } from "../../src/parser/ast";
import { describe, test, expect } from "bun:test";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../../src/parser/parse";
import { toBytes } from "../harness";

describe("arithmetic", () => {
  test("preserves multiplication precedence over addition", () => {
    const ast = parse(toBytes("const x=1+2*3;"));
    expect(Array.from(ast.kinds.slice(-2))).toEqual([SyntaxKind.BinaryExpression, SyntaxKind.BinaryExpression]);
    expect(Array.from(ast.kinds.slice(-2), (_kind, offset) => operatorText(ast, ast.nodeCount - 2 + offset))).toEqual(["*", "+"]);
    expect(Array.from(ast.firstChildren.slice(-2))).toEqual([5, 4]);
  });

  test("parses bitwise and shift operators", () => {
    const ast = parse(toBytes("let value = (12 >> 2) & 3;"));
    expect(ast.kinds.filter((kind) => kind === SyntaxKind.BinaryExpression)).toHaveLength(2);
  });

  test("retains a grouped expression node", () => {
    const ast = parse(toBytes("let value = (2 + 3) * 4;"));
    expect(ast.kinds.filter((kind) => kind === SyntaxKind.ParenthesizedExpression)).toHaveLength(1);
  });
});
