import { nodeLength } from "../../src/parser/ast";
import { describe, test, expect } from "bun:test";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../../src/parser/parse";
import { toBytes } from "../harness";
import { parentIndices } from "../harness";

describe("function calls", () => {
  test("stores a call and its argument rows", () => {
    const ast = parse(toBytes('console.log("ok");'));
    const call = ast.kinds.indexOf(SyntaxKind.CallExpression);
    expect(call).toBeGreaterThan(0);
    expect(parentIndices(ast)[call]).toBe(1);
    expect(ast.kinds[ast.firstChildren[call]]).toBe(SyntaxKind.PropertyAccessExpression);
    expect(ast.kinds[ast.nextSiblings[ast.firstChildren[call]]]).toBe(SyntaxKind.StringLiteral);
    expect(nodeLength(ast, call)).toBe(17);
  });
});
