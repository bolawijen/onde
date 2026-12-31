import { expect, test } from "bun:test";
import { compile } from "../harness";

test("CompileContext Bytes fields expose their header length", () => {
  const result = compile(
    "function size(compileCtx: CompileContext) { return compileCtx.internPool.length; }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});

test("CompileContext instruction bytes expose their header length", () => {
  const result = compile(
    "function size(compileCtx: CompileContext) { return compileCtx.instructs.length; }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});

test("ParseContext SoA arrays accept indexed scalar assignments", () => {
  const result = compile(
    "function update(parseCtx: ParseContext, index: number, value: number) { " +
    "parseCtx.fieldValues[index] = value + 1; }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});

test("ParseContext byte columns expose growable byte sequences", () => {
  const result = compile(
    "function append(parseCtx: ParseContext, kind: number) { parseCtx.fieldKinds.push(kind); }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});

test("CompileContext Bytes sequences append one-byte values", () => {
  const result = compile(
    "function append(compileCtx: CompileContext, value: number) { " +
    "compileCtx.instructs.push(0x48); }",
  );
  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.instructs.length).toBeGreaterThan(0);
});
