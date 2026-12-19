import { expect, test } from "bun:test";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { canLowerTableElementIndex } from "../../src/node_modules/compiler/eval-element-access";
import { createContext } from "../../src/node_modules/compiler/context";
import { compile, parse } from "../harness";

test("native element indexes preserve 64-bit bitwise constant semantics", () => {
  const ctx = compile(
    "let values = [10, 20, 30, 40]; " +
    "const andValue = values[4294967297 & 3]; " +
    "const orValue = values[4294967296 | 1]; " +
    "const xorValue = values[4294967296 ^ 4294967299]; " +
    "const notValue = values[~4294967294];",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native element-index validation accepts statically folded bitwise operands", () => {
  const table = parse("values[4294967296 | 1];");
  const access = table.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const object = table.firstChildren[access];
  const argument = table.nextSiblings[object];

  expect(canLowerTableElementIndex(table, argument, createContext())).toBe(true);
});
