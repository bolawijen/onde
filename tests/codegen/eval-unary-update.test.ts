import { expect, test } from "bun:test";
import { compile } from "../harness";

test("postfix increment lowers a numeric binding", () => {
  const ctx = compile("let value = 1; const previous = value++;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("prefix increment lowers a numeric binding", () => {
  const ctx = compile("let value = 1; const current = ++value;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("postfix decrement lowers a numeric binding", () => {
  const ctx = compile("let value = 1; const previous = value--;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("prefix decrement lowers a numeric binding", () => {
  const ctx = compile("let value = 1; const current = --value;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("object property updates preserve the property layout", () => {
  const ctx = compile("let counter = { value: 1 }; const previous = counter.value++;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.objectPropCounts.length).toBeGreaterThan(0);
});

test("float object property updates preserve the float slot", () => {
  const ctx = compile("let counter = { value: 1.5 }; const previous = counter.value++;");
  expect(Array.from(ctx.warnings)).toEqual([]);
});
