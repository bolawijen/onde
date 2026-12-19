import { expect, test } from "bun:test";
import { parse } from "../../node_modules/parser/parse";
import { toBytes } from "../harness";

test("parser rejects deeply nested unary expressions before overflowing the stack", () => {
  const source = "!".repeat(160) + "true;";
  expect(() => parse(toBytes(source))).toThrow(/parser recursion limit/);
});

test("parser rejects deeply nested grouping before overflowing the stack", () => {
  const source = "(".repeat(96) + "true" + ")".repeat(96) + ";";
  expect(() => parse(toBytes(source))).toThrow(/parser recursion limit/);
});

test("parser bounds nested blocks", () => {
  const source = "{".repeat(160) + "}".repeat(160);
  expect(() => parse(toBytes(source))).toThrow(/parser recursion limit/);
});

test("template interpolation shares the parser invocation recursion budget", () => {
  let expression = "value";
  for (let depth = 0; depth < 140; depth++)
    expression = "`x${" + expression + "}`";
  expect(() => parse(toBytes("const value = " + expression + ";"))).toThrow(/parser recursion limit/);
});
