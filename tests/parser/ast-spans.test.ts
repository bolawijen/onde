import { expect, test } from "bun:test";
import { nodeLength } from "../../node_modules/ast";
import { Bytes } from "../../node_modules/bytes";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";

function parseSource(source: string) {
  const bytes = new Bytes(0);
  bytes.writeUtf8(source);
  return parse(bytes);
}

function nodeSource(source: string, kind: number): string {
  const ast = parseSource(source);
  const node = ast.kinds.findIndex((value) => value === kind);
  expect(node).toBeGreaterThanOrEqual(0);
  return source.slice(ast.starts[node], ast.starts[node] + nodeLength(ast, node));
}

test("call expression spans skip delimiters in comments before the argument list", () => {
  const source = "const value = invoke /* ( ignored */ (item);";
  expect(nodeSource(source, SyntaxKind.CallExpression))
    .toBe("invoke /* ( ignored */ (item)");
});

test("call expression spans ignore closing parentheses inside argument comments", () => {
  const source = "const value = invoke(item /* ) ignored */, next);";
  expect(nodeSource(source, SyntaxKind.CallExpression))
    .toBe("invoke(item /* ) ignored */, next)");
});

test("element access spans skip brackets in comments before the index", () => {
  const source = "const value = values /* [ ignored */ [index];";
  expect(nodeSource(source, SyntaxKind.ElementAccessExpression))
    .toBe("values /* [ ignored */ [index]");
});

test("object literal spans ignore closing braces inside comments", () => {
  const source = "const value = { item: 1, /* } ignored */ next: 2 };";
  expect(nodeSource(source, SyntaxKind.ObjectLiteralExpression))
    .toBe("{ item: 1, /* } ignored */ next: 2 }");
});

test("type alias spans ignore separators and braces inside comments", () => {
  const source = "type Shape = { value: string; /* ; } ignored */ next: number };";
  expect(nodeSource(source, SyntaxKind.TypeAliasDeclaration))
    .toBe("type Shape = { value: string; /* ; } ignored */ next: number };");
});

test("import specifier spans ignore closing braces inside comments", () => {
  const source = 'import { value as renamed /* } ignored */ } from "./module";';
  expect(nodeSource(source, SyntaxKind.ImportSpecifier))
    .toBe("value as renamed");
});

test("import specifier spans retain comments between the imported name and alias", () => {
  const source = 'import { value /* alias */ as renamed } from "./module";';
  expect(nodeSource(source, SyntaxKind.ImportSpecifier))
    .toBe("value /* alias */ as renamed");
});

test("typed variable spans skip comments around the type annotation", () => {
  const source = "let value /* annotation */ : /* { ignored */ number;";
  expect(nodeSource(source, SyntaxKind.VariableDeclaration))
    .toBe("value /* annotation */ : /* { ignored */ number");
});


test("numeric spans follow source tokens without storing end offsets", () => {
  const source = "const values = [.5e-2, 1_000.25, 0xFF, 0b1010n, 42n, 5e+2];";
  const ast = parseSource(source);
  const spans = Array.from(ast.kinds, (kind, node) =>
    kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.BigIntLiteral
      ? source.slice(ast.starts[node], ast.starts[node] + nodeLength(ast, node)) : ""
  ).filter(Boolean);
  expect(spans).toEqual([".5e-2", "1_000.25", "0xFF", "0b1010n", "42n", "5e+2"]);
});
