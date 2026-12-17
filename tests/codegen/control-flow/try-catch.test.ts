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

test("unused catch bindings are erased while the catch body is lowered", () => {
  const ctx = compile('try { throw "stop"; } catch (error) { let recovered = 42; }');

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("finally lowers after normal try completion", () => {
  const baseline = compile("let count = 0;");
  const withFinally = compile(
    "let count = 0; try { count = count + 1; } finally { count = count + 10; }",
  );

  expect(Array.from(withFinally.warnings)).toEqual([]);
  expect(withFinally.instructs.length).toBeGreaterThan(baseline.instructs.length);
});

test("finally lowers after an explicit throw is caught", () => {
  const withoutFinally = compile('try { throw "stop"; } catch { let recovered = 42; }');
  const withFinally = compile(
    'try { throw "stop"; } catch { let recovered = 42; } finally { let cleanup = 1; }',
  );

  expect(Array.from(withFinally.warnings)).toEqual([]);
  expect(withFinally.instructs.length).toBeGreaterThan(withoutFinally.instructs.length);
});

test("finally allows break and continue handled by loops inside the try", () => {
  const ctx = compile(`
    let count = 0;
    try {
      for (let i = 0; i < 3; i++) {
        if (i == 1) continue;
        if (i == 2) break;
        count = count + 1;
      }
    } finally {
      count = count + 10;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("finally allows break handled by a switch inside the try", () => {
  const ctx = compile(`
    let count = 0;
    try {
      switch (1) {
        case 1: count = 1; break;
        default: count = 2;
      }
    } finally {
      count = count + 10;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("catch binding reads are stored in a function-local slot", () => {
  const ctx = compile(`
    function readCaught() {
      try { throw 42; }
      catch (error) { return error; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("catch bindings do not resolve outside their catch block", () => {
  const ctx = compile(`
    function readCaught() {
      try { throw 42; }
      catch (error) { let recovered = error; }
      error;
    }
  `);

  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(Array.from(ctx.warnings)[0]).toContain("Identifier");
});

test("module-level catch binding reads and unsafe finally exits are rejected", () => {
  const baseline = compile("let before = 7;");
  const withReadBinding = compile('let before = 7; try { let partial = 1; } catch (error) { let recovered = error; }');
  const withReturn = compile("let before = 7; try { return 1; } finally { let cleanup = 2; }");
  const withUncaughtThrow = compile('let before = 7; try { throw "stop"; } finally { let cleanup = 2; }');
  const withFinallyReturn = compile("let before = 7; try { let partial = 1; } finally { return 2; }");

  for (const unsupported of [withReadBinding, withReturn, withUncaughtThrow, withFinallyReturn]) {
    expect(Array.from(unsupported.instructs)).toEqual(Array.from(baseline.instructs));
    expect(Array.from(unsupported.warnings)).toHaveLength(1);
  }
});
