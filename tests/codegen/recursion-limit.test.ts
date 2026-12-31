import { expect, test } from "bun:test";
import * as ts from "../../stage0/compiler/typescript";
import { parseStage0 } from "../support/stage0";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";

test("Stage0 parser retains nested parenthesized expressions", () => {
  const file = parseStage0("const value = (((1)));");
  let expression = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0].initializer;
  let depth = 0;
  while (expression?.kind === ts.SyntaxKind.ParenthesizedExpression) {
    depth++;
    expression = (expression as ts.ParenthesizedExpression).expression;
  }
  expect(depth).toBe(3);
  expect(expression?.kind).toBe(ts.SyntaxKind.NumericLiteral);
});

test("separate compile contexts own independent source state", () => {
  const first = createContext();
  const second = createContext();
  first.currentParseContext = createParseContext(new Bytes());
  second.currentParseContext = createParseContext(new Bytes());
  first.instructs.push(0x90);
  first.currentParseContext.identifiers!.push(1);
  expect(second.instructs.length).toBe(0);
  expect(second.currentParseContext.identifiers).toEqual([]);
  expect(first.instructs).not.toBe(second.instructs);
  expect(first.currentParseContext.identifiers).not.toBe(second.currentParseContext.identifiers);
});
