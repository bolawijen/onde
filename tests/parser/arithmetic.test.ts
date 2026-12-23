
import { describe, test, expect } from "bun:test";
import { SyntaxKind, isBinaryKind } from "../../node_modules/syntax";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";

describe("arithmetic", () => {
  test("preserves multiplication precedence over addition", () => {
    const ast = parse(toBytes("const x=1+2*3;"));
    expect(Array.from(ast.kinds.slice(-3, -1))).toEqual([
      SyntaxKind.AsteriskToken,
      SyntaxKind.PlusToken,
    ]);
    expect(Array.from(ast.firstChildren.slice(-3, -1))).toEqual([5, 4]);
  });

  test("parses bitwise and shift operators", () => {
    const ast = parse(toBytes("let value = (12 >> 2) & 3;"));
    expect(ast.kinds.filter((kind) => isBinaryKind(kind))).toHaveLength(2);
  });

  test("retains a grouped expression node", () => {
    const ast = parse(toBytes("let value = (2 + 3) * 4;"));
    expect(ast.kinds.filter((kind) => kind === SyntaxKind.ParenthesizedExpression)).toHaveLength(1);
  });
});
