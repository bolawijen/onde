import { nodeLength, numericLiteralValue } from "../../node_modules/ast";
import { describe, test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../../node_modules/parser/parse";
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

  test("retains native parameter default initializer for codegen prologue", () => {
    const ast = parse(toBytes("function withDefault(value = 0) { return value; }"));
    const declaration = ast.kinds.indexOf(SyntaxKind.FunctionDeclaration);
    const name = ast.firstChildren[declaration];
    const parameter = ast.nextSiblings[name];
    const initializer = ast.nextSiblings[ast.firstChildren[parameter]];

    expect(initializer).toBeGreaterThan(0);
    expect(ast.kinds[initializer]).toBe(SyntaxKind.NumericLiteral);
    expect(numericLiteralValue(ast, initializer)).toBe(0);
  });

});
