import { test, expect } from "bun:test";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";

test("dispatches mixed top-level declarations, control flow, and expression statements", () => {
  const source = [
    "export const first = 1;",
    "class Box {}",
    "interface Shape {}",
    "enum Mode { Read }",
    "type Alias = number;",
    "function read(value: number) { return value; }",
    "if (first) read(first);",
    "switch (first) { case 1: break; default: break; }",
    "while (false) break;",
    "for (;;) { break; }",
    "try { read(first); } catch (error) { read(0); }",
    "read(first);",
  ].join("\n");

  const ast = parse(toBytes(source));
  const kinds = Array.from(ast.kinds);
  for (const kind of [
    SyntaxKind.VariableStatement,
    SyntaxKind.ClassDeclaration,
    SyntaxKind.InterfaceDeclaration,
    SyntaxKind.EnumDeclaration,
    SyntaxKind.TypeAliasDeclaration,
    SyntaxKind.FunctionDeclaration,
    SyntaxKind.IfStatement,
    SyntaxKind.SwitchStatement,
    SyntaxKind.WhileStatement,
    SyntaxKind.ForStatement,
    SyntaxKind.TryStatement,
    SyntaxKind.ReturnStatement,
    SyntaxKind.ExpressionStatement,
  ]) expect(kinds).toContain(kind);

  const first = ast.firstChildren[0];
  expect(ast.kinds[first]).toBe(SyntaxKind.VariableStatement);
  expect(ast.starts[first]).toBe("export ".length);
});
