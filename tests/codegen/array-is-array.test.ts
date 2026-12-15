import { expect, test } from "bun:test";
import createContext from "../../src/codegen/context";
import {
  ARG_ARRAY, ARG_BYTE_BUFFER, ARG_LIST, ARG_NUMBER, ARG_OBJECT, ARG_STRING,
  writeArg, writeArgList,
} from "../../src/codegen/args";
import { isArray } from "../../src/plugins/array";

function emittedBoolean(kind: number | undefined, value = 0): number {
  const ctx = createContext();
  const args = writeArgList(kind === undefined ? 0 : 1, ctx);
  if (kind !== undefined) writeArg(args, 0, kind, value, ctx);
  expect(isArray(args, ctx)).toBe(0);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i).toString(16).padStart(2, "0")).join(" "))
    .toBe(valueFor(kind));
  return ctx.instructs.getUint8(1);
}

function valueFor(kind: number | undefined): string {
  const result = kind === ARG_LIST || kind === ARG_ARRAY ? 1 : 0;
  return `b8 ${result.toString(16).padStart(2, "0")} 00 00 00`;
}

test("Array.isArray emits true only for known array arguments", () => {
  const ctx = createContext();
  const child = writeArgList(0, ctx);
  const args = writeArgList(1, ctx);
  writeArg(args, 0, ARG_LIST, child, ctx);
  expect(isArray(args, ctx)).toBe(0);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
    .toEqual([0xb8, 1, 0, 0, 0]);

  const arrayArgs = writeArgList(1, createContext());
  const arrayCtx = createContext();
  const arrayCall = writeArgList(1, arrayCtx);
  writeArg(arrayCall, 0, ARG_ARRAY, 3, arrayCtx);
  isArray(arrayCall, arrayCtx);
  expect(Array.from({ length: 5 }, (_, i) => arrayCtx.instructs.getUint8(i)))
    .toEqual([0xb8, 1, 0, 0, 0]);
});

test("Array.isArray emits false for known non-array arguments and no arguments", () => {
  for (const [kind, value] of [
    [ARG_NUMBER, 42], [ARG_STRING, 1], [ARG_BYTE_BUFFER, 1], [ARG_OBJECT, 2],
  ]) {
    const ctx = createContext();
    const args = writeArgList(1, ctx);
    writeArg(args, 0, kind, value, ctx);
    isArray(args, ctx);
    expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
      .toEqual([0xb8, 0, 0, 0, 0]);
  }

  const ctx = createContext();
  const args = writeArgList(0, ctx);
  isArray(args, ctx);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(i)))
    .toEqual([0xb8, 0, 0, 0, 0]);
});

test("Array.isArray rejects an unclassified runtime pointer", () => {
  const ctx = createContext();
  const args = writeArgList(1, ctx);
  writeArg(args, 0, 3, 0, ctx);
  expect(() => isArray(args, ctx)).toThrow("cannot classify an unknown runtime value");
});
