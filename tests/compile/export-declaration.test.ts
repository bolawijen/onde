import { expect, test } from "bun:test";
import { readInternText, readNumericConstant } from "../../node_modules/codegen/name";
import { compile } from "../harness";

test("exported variable declaration preserves its constant value", () => {
  const ctx = compile("export const answer = 42;");
  const answer = ctx.currentParseContext!.identifiers!.find(id => readInternText(id, ctx) === "answer");
  expect(answer).toBeDefined();
  expect(readNumericConstant(answer!, ctx)).toBe(42);
});
