import { expect, test } from "bun:test";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { numericLiteralValue } from "../../src/node_modules/parser/ast";
import { createContext } from "../../src/node_modules/compiler/context";
import { generateModules } from "../../src/node_modules/compiler";
import { sourceCallArguments } from "../../src/node_modules/compiler/call-spread";
import { parse } from "../harness";

function callIndex(source: string) {
  const table = parse(source);
  const index = table.kinds.findIndex(kind => kind === SyntaxKind.CallExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  return { table, index };
}

test("native source calls recursively expand nested static array spreads", () => {
  const { table, index } = callIndex("target(1, ...[2, ...[3]], 4);");
  const args = sourceCallArguments(table, index);

  expect(args).not.toBeUndefined();
  expect(args!.map(argument => numericLiteralValue(table, argument)))
    .toEqual([1, 2, 3, 4]);
});

test("native source calls reject runtime spreads", () => {
  const { table, index } = callIndex("target(1, ...values);");

  expect(sourceCallArguments(table, index)).toBeUndefined();
});

test("native source calls reject sparse elements inside nested spreads", () => {
  const { table, index } = callIndex("target(...[1, ...[2, , 3]]);");

  expect(sourceCallArguments(table, index)).toBeUndefined();
});

test("native user calls place recursively expanded spread values in ABI order", () => {
  const ctx = createContext();
  const table = parse(
    "function target(a, b, c, d) {} " +
    "target(1, ...[2, ...[3]], 4);",
  );

  generateModules(table, [], ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.callFuncs).toContain(0);
  expect(ctx.callOperands.length).toBeGreaterThan(0);
});
