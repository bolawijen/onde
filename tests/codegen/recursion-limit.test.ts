import { expect, test } from "bun:test";
import { compile } from "../harness";

function nestedExpression(depth: number): string {
  return "(".repeat(depth) + "1" + ")".repeat(depth);
}

test("selfhost expression parsing rejects excessive parenthesis depth", () => {
  expect(() => compile("const value = " + nestedExpression(300) + ";")).toThrow();
});

test("separate compile contexts keep expression nesting state isolated", () => {
  const shallow = compile("const value = " + nestedExpression(8) + ";");
  expect(Array.from(shallow.warnings)).toEqual([]);
  expect(() => compile("const value = " + nestedExpression(300) + ";")).toThrow();
  const next = compile("const value = 42;");
  expect(Array.from(next.warnings)).toEqual([]);
});
