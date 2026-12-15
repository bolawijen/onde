import { expect, test } from "bun:test";
import { createContext } from "../../../src/codegen/context";
import { collectFunctions } from "../../../src/codegen/functions";
import { readIntern, writeNameId } from "../../../src/name";
import { parse } from "../../harness";

test("function parameters use all six System V argument registers", () => {
  const ast = parse("function sum(a, b, c, d, e, f) { return a + b + c + d + e + f; }");
  const ctx = createContext();
  collectFunctions(ast, ctx);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.funcParamCounts).toEqual([6]);

  ctx.localNames = [];
  const registers = ["a", "b", "c", "d", "e", "f"].map((name) =>
    writeNameId(readIntern(name, ctx), ctx),
  );
  expect(registers).toEqual([12, 13, 14, 15, 3, 5]);
});

test("function arity above six is rejected", () => {
  const ast = parse("function tooMany(a, b, c, d, e, f, g) { return a; }");
  const ctx = createContext();
  collectFunctions(ast, ctx);

  expect(ctx.funcNames).toHaveLength(0);
  expect(ctx.warnings).toEqual([
    'function "tooMany" at byte 0 has 7 parameters; the current limit is 6',
  ]);
});
