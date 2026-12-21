import { expect, test } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";
import { SyntaxKind } from "../../node_modules/syntax";

test("parser rejects deeply nested unary expressions before overflowing the stack", () => {
  const source = "!".repeat(160) + "true;";
  expect(() => parse(toBytes(source))).toThrow(/parser recursion limit \(128\) exceeded at byte \d+/);
});

test("parser rejects deeply nested grouping before overflowing the stack", () => {
  const source = "(".repeat(96) + "true" + ")".repeat(96) + ";";
  expect(() => parse(toBytes(source))).toThrow(/parser recursion limit \(128\) exceeded at byte \d+/);
});

test("parser bounds nested blocks", () => {
  const source = "{".repeat(160) + "}".repeat(160);
  expect(() => parse(toBytes(source))).toThrow(/parser recursion limit \(128\) exceeded at byte \d+/);
});

test("parser bounds right-associative conditional nesting", () => {
  let expression = "value";
  for (let depth = 0; depth < 160; depth++)
    expression = "true ? " + expression + " : false";
  expect(() => parse(toBytes("const value = " + expression + ";"))).toThrow(/parser recursion limit \(128\) exceeded at byte \d+/);
});

test("parser bounds recursive else-if chains", () => {
  const source = "if (true) ; else ".repeat(160) + "if (true) ;";
  expect(() => parse(toBytes(source))).toThrow(/parser recursion limit \(128\) exceeded at byte \d+/);
});

test("separate parser invocations do not share recursion state", () => {
  const first = parse(toBytes("const first = 1;"));
  const second = parse(toBytes("const second = 2;"));
  expect(first.kinds.length).toBeGreaterThan(1);
  expect(second.kinds.length).toBeGreaterThan(1);
});
