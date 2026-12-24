import { nodeLength, numericLiteralValue } from "../../node_modules/ast";
import { describe, test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { parentIndices } from "../harness";

describe("function calls", () => {
  test("stores console.log and its source-backed string argument", () => {
    const source = 'console.log("hello, world");';
    const ast = parse(toBytes(source));
    const call = ast.kinds.indexOf(SyntaxKind.CallExpression);
    expect(call).toBeGreaterThan(0);
    expect(parentIndices(ast)[call]).toBe(1);

    const callee = ast.firstChildren[call];
    const receiver = ast.firstChildren[callee];
    const member = ast.nextSiblings[receiver];
    const argument = ast.nextSiblings[callee];

    expect(ast.kinds[callee]).toBe(SyntaxKind.PropertyAccessExpression);
    expect(ast.kinds[receiver]).toBe(SyntaxKind.Identifier);
    expect(source.slice(ast.starts[receiver], ast.starts[receiver] + nodeLength(ast, receiver))).toBe("console");
    expect(ast.kinds[member]).toBe(SyntaxKind.Identifier);
    expect(source.slice(ast.starts[member], ast.starts[member] + nodeLength(ast, member))).toBe("log");
    expect(ast.kinds[argument]).toBe(SyntaxKind.StringLiteral);
    expect(source.slice(ast.starts[argument], ast.starts[argument] + nodeLength(ast, argument))).toBe('"hello, world"');
    expect(nodeLength(ast, call)).toBe('console.log("hello, world")'.length);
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
