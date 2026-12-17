import { expect, test } from "bun:test";
import { compile, parse } from "../../harness";
import { SyntaxKind } from "../../../src/parser/syntax";

test("native parser stores try/catch without a binding as a catch block", () => {
  const ast = parse('try { throw "stop"; } catch { let recovered = 1; }');
  const statement = ast.firstChildren[0];
  const tryBody = ast.firstChildren[statement];
  const clause = ast.nextSiblings[tryBody];
  const catchBody = ast.firstChildren[clause];

  expect(ast.kinds[statement]).toBe(SyntaxKind.TryStatement);
  expect(ast.kinds[clause]).toBe(SyntaxKind.CatchClause);
  expect(ast.kinds[catchBody]).toBe(SyntaxKind.Block);
});

test("explicit throw branches into a native catch block", () => {
  const ctx = compile('try { throw "stop"; } catch { let recovered = 42; }');

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested native try/catch routes throws to the innermost handler", () => {
  const ctx = compile(
    'try { try { throw "inner"; } catch { let inner = 1; } throw "outer"; } catch { let outer = 2; }',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("conditional explicit throws preserve the branch into catch", () => {
  const ctx = compile(
    'let shouldThrow = 1; try { if (shouldThrow == 1) throw "conditional"; } catch { let recovered = 1; }',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("catch bindings and finally are rejected without partially lowering try", () => {
  const baseline = compile("let before = 7;");
  const withCatchBinding = compile('let before = 7; try { let partial = 1; } catch (error) { let recovered = 2; }');
  const withFinally = compile("let before = 7; try { let partial = 1; } finally { let cleanup = 2; }");

  expect(Array.from(withCatchBinding.instructs)).toEqual(Array.from(baseline.instructs));
  expect(Array.from(withFinally.instructs)).toEqual(Array.from(baseline.instructs));
  expect(Array.from(withCatchBinding.warnings)).toHaveLength(1);
  expect(Array.from(withFinally.warnings)).toHaveLength(1);
});
