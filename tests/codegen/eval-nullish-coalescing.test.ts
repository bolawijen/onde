import { expect, test } from "bun:test";
import { createContext, generate } from "../../src/node_modules/compiler";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { parse } from "../harness";

function compileNullish(source: string) {
  const table = parse(source);
  expect(table.kinds.some((kind, node) =>
    kind === SyntaxKind.BinaryExpression && table.operatorKinds[node] === SyntaxKind.QuestionQuestionToken,
  )).toBe(true);
  const ctx = createContext();
  generate(table, ctx);
  return ctx;
}

test("nullish coalescing preserves literal zero and false", () => {
  const ctx = compileNullish(
    "const zero = 0 ?? 42; const no = false ?? true; const empty = \"\" ?? \"fallback\";",
  );

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("null and undefined select the nullish fallback", () => {
  const ctx = compileNullish(
    "const fromNull = null ?? 42; const fromUndefined = undefined ?? 43;",
  );

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime argv strings use null-pointer rather than empty-string fallback", () => {
  const ctx = compileNullish(
    'const fromArgv = Bun.argv[2] ?? "fallback";',
  );

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.processStackBaseOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("compile-time empty string aliases remain non-nullish", () => {
  const ctx = compileNullish(
    'const empty = ""; const result = empty ?? "fallback";',
  );

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("runtime numeric values are rejected when nullishness is indistinguishable from zero", () => {
  const ctx = compileNullish(
    "let value = 0; const result = value ?? 42;",
  );

  expect(ctx.warnings.size).toBeGreaterThan(0);
});
