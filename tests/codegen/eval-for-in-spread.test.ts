import { expect, test } from "bun:test";
import { compile, parse } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { readU32 } from "../../node_modules/codegen/args";
import { SyntaxKind } from "../../node_modules/syntax";

function lastBoundKey(ctx: ReturnType<typeof compile>, name = "key"): number {
  return readU32(ctx.stringVals, readIntern(name, ctx)) ?? -1;
}

test("native parser represents for-in object spreads with SpreadAssignment", () => {
  const ast = parse("for (const key in { ...{ first: 1 } }) {}");
  expect(Array.from(ast.kinds).slice(0, ast.nodeCount)).toContain(SyntaxKind.SpreadAssignment);
});

test("for-in expands nested object literal spreads and preserves key insertion order", () => {
  const ctx = compile(
    "for (const key in { first: 1, ...{ second: 2, ...{ third: 3 } }, last: 4 }) {}",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(lastBoundKey(ctx)).toBe(readIntern("last", ctx) + 1);
});

test("for-in enumerates each duplicate object key only once", () => {
  const ctx = compile(
    "for (const key in { repeated: 1, ...{ repeated: 2, tail: 3 } }) {}",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(lastBoundKey(ctx)).toBe(readIntern("tail", ctx) + 1);
});

test("for-in expands nested array literal spreads before assigning index keys", () => {
  const ctx = compile(
    "for (const key in [1, ...[2, ...[3]], 4]) {}",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(lastBoundKey(ctx)).toBe(readIntern("3", ctx) + 1);
});

test("for-in sorts integer-index object keys before string keys", () => {
  const ctx = compile("for (const key in { 3: 0, label: 1, 1: 2, 2: 3 }) {}");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(lastBoundKey(ctx)).toBe(readIntern("label", ctx) + 1);
});

test("for-in rejects object spreads from runtime identifiers", () => {
  const ctx = compile(
    "let source = { first: 1 }; for (const key in { ...source }) {}",
  );

  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(Array.from(ctx.warnings)[0]).toContain("source ForInStatement");
});
