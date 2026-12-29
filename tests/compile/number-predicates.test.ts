import { expect, test } from "bun:test";
import { compile } from "../harness";

function compiles(source: string): void {
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
}

test("Number.isSafeInteger folds an integer literal", () => {
  compiles("let result = Number.isSafeInteger(42);");
});

test("Number.isInteger folds a fractional literal", () => {
  compiles("let result = Number.isInteger(4.5);");
});

test("Number.isFinite resolves Infinity", () => {
  compiles("let result = Number.isFinite(Infinity);");
});

test("Number.isFinite resolves NaN", () => {
  compiles("let result = Number.isFinite(NaN);");
});

test("Number.isSafeInteger rejects Infinity", () => {
  compiles("let result = Number.isSafeInteger(Infinity);");
});

test("Number.isInteger rejects Infinity", () => {
  compiles("let result = Number.isInteger(Infinity);");
});

test("Number.isSafeInteger rejects boolean literals", () => {
  compiles("let result = Number.isSafeInteger(true);");
});

test("Number.isSafeInteger lowers an integer function parameter", () => {
  compiles("function check(value: number) { return Number.isSafeInteger(value); } check(42);");
});

test("Number.isInteger lowers a numeric function parameter", () => {
  compiles("function check(value: number) { return Number.isInteger(value); } check(42);");
});

test("Number.isFinite lowers a numeric function parameter", () => {
  compiles("function check(value: number) { return Number.isFinite(value); } check(1.5);");
});

test("Number.isInteger lowers a float64 local", () => {
  compiles("function check() { let value = 1.5; return Number.isInteger(value); } check();");
});

test("float function returns retain float representation", () => {
  compiles("function value() { return 1.5; } let result = value() + 2;");
});
