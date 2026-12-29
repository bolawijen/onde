import { expect, test } from "bun:test";
import { readIntern } from "../../node_modules/codegen/name";
import { compile } from "../harness";

test("float arithmetic lowers mixed numeric operands", () => {
  const ctx = compile("let value = 1.5; const result = value + 2;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("float compound assignments retain float metadata", () => {
  const ctx = compile("let value = 1.5; value += 2.25;");
  const id = readIntern("value", ctx);
  expect(ctx.floatVars[id]).toBe(1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("float object properties retain their slot type after compound addition", () => {
  const ctx = compile("let counter = { value: 1.5 }; counter.value += 2;");
  const id = readIntern("counter", ctx);
  const layout = ctx.objectLayouts[id];
  const slot = ctx.objectPropStarts[layout];
  expect(ctx.objectPropValueTypes[slot]).toBe(4);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("float comparisons lower ordered conditions", () => {
  const ctx = compile("let value = 1.5; const result = value < 2.5;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
