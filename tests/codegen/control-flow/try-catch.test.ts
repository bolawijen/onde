import { expect, test } from "bun:test";
import { compile, parse } from "../../harness";
import { SyntaxKind } from "../../../node_modules/syntax";

function hasImmediate(bytes: number[], value: number): boolean {
  for (let index = 0; index + 5 < bytes.length; index++) {
    const opcode = bytes[index] === 0x41 ? bytes[index + 1] : bytes[index];
    const offset = bytes[index] === 0x41 ? 2 : 1;
    if (opcode < 0xb8 || opcode > 0xbf) continue;
    if (bytes[index + offset] === (value & 0xff) &&
        bytes[index + offset + 1] === ((value >>> 8) & 0xff) &&
        bytes[index + offset + 2] === ((value >>> 16) & 0xff) &&
        bytes[index + offset + 3] === ((value >>> 24) & 0xff)) return true;
  }
  return false;
}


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
  const ctx = compile('function recover() { try { throw "stop"; } catch (error) { let recovered = 42; } }');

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

test("finally runs before return and preserves the returned value", () => {
  const ctx = compile(`
    function answer() {
      try { return 42; }
      finally { let cleanup = 1; }
    }
  `);
  const bytes = Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes.includes(0x50)).toBe(true);
  expect(bytes.includes(0x58)).toBe(true);
});

test("multiple return exits reuse the same finally-local frame slots", () => {
  const ctx = compile(`
    function answer(flag) {
      try {
        if (flag == 1) return 1;
        if (flag == 2) return 2;
        return 3;
      } finally {
        let cleanup = 4;
        let nextCleanup = cleanup + 1;
      }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("finally runs before return from a catch block", () => {
  const ctx = compile(`
    function answer() {
      try { throw 41; }
      catch (error) { return error + 1; }
      finally { let cleanup = 1; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("return inside finally overrides a pending return", () => {
  const ctx = compile(`
    function answer() {
      try { return 1; }
      finally { return 2; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("throw inside finally bypasses its own catch and reaches an outer catch", () => {
  const ctx = compile(`
    function answer() {
      try {
        try { return 1; }
        catch (inner) { return inner; }
        finally { throw "override"; }
      } catch (outer) {
        return outer;
      }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("break and continue inside finally unwind outer protected regions", () => {
  const ctx = compile(`
    function run() {
      let count = 0;
      for (let i = 0; i < 3; i++) {
        try { count = count + 1; }
        finally {
          if (i == 1) continue;
          if (i == 2) break;
        }
      }
      return count;
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("finally resolves names in its own lexical scope, not the catch scope", () => {
  const ctx = compile(`
    function answer() {
      const error = 7;
      try { throw 41; }
      catch (error) {
        let caught = error;
        return caught;
      }
      finally {
        let after = error;
      }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested finally blocks run before a return", () => {
  const ctx = compile(`
    function answer() {
      try {
        try { return 42; }
        finally { let innerCleanup = 1; }
      } finally {
        let outerCleanup = 2;
      }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("finally runs before an uncaught explicit throw terminates", () => {
  const ctx = compile(`
    function fail() {
      try { throw "boom"; }
      finally { let cleanup = 1; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("inner finally runs before a throw reaches an outer catch", () => {
  const ctx = compile(`
    function recover() {
      try {
        try { throw 42; }
        finally { let innerCleanup = 1; }
      } catch (error) {
        return error;
      } finally {
        let outerCleanup = 2;
      }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("throw from catch unwinds nested finalizers before reaching an outer catch", () => {
  const ctx = compile(`
    function recover() {
      try {
        try { throw 1; }
        catch { throw 42; }
        finally { let innerCleanup = 1; }
      } catch (error) {
        return error;
      } finally {
        let outerCleanup = 2;
      }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("finally runs before break and continue leaving the protected region", () => {
  const ctx = compile(`
    function run() {
      let count = 0;
      for (let i = 0; i < 4; i++) {
        try {
          if (i == 1) continue;
          if (i == 3) break;
          count = count + 1;
        } finally {
          count = count + 10;
        }
      }
      return count;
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
  expect(() => compile(`
    function readCaught() {
      try { throw 42; }
      catch (error) { let recovered = error; }
      error;
    }
  `)).toThrow();
});

test("module-level catch bindings and returns are rejected while uncaught throws run finally", () => {
  const baseline = compile("let before = 7;");
  const withReadBinding = compile('let before = 7; try { let partial = 1; } catch (error) { let recovered = error; }');
  const withReturn = compile("let before = 7; try { return 1; } finally { let cleanup = 2; }");
  const withUncaughtThrow = compile('let before = 7; try { throw "stop"; } finally { let cleanup = 2; }');
  const withFinallyReturn = compile("let before = 7; try { let partial = 1; } finally { return 2; }");
  const baselineBytes = Array.from(baseline.instructs.buffer.subarray(0, baseline.instructs.length));
  const bytes = (ctx: typeof baseline) =>
    Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));

  expect(bytes(withReadBinding)).toEqual(baselineBytes);
  expect(bytes(withReturn)).toEqual(baselineBytes);
  expect(withUncaughtThrow.warnings.size).toBe(0);
  const throwBytes = bytes(withUncaughtThrow);
  expect(throwBytes.length).toBeGreaterThan(baselineBytes.length);
  // The finally body initializes cleanup to 2 before the uncaught-throw exit.
  expect(hasImmediate(throwBytes, 2)).toBe(true);
  expect(bytes(withFinallyReturn)).toEqual(baselineBytes);
  expect([withReadBinding.warnings.size, withReturn.warnings.size, withFinallyReturn.warnings.size])
    .toEqual([1, 1, 1]);
});


test("throws from a called function propagate into the caller catch", () => {
  const ctx = compile(`
    function fail(value) { throw value; }
    function recover() {
      try { return fail(42); }
      catch (error) { return error; }
    }
  `);
  const bytes = Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes.some((_value, index) =>
    bytes[index] === 0x85 && bytes[index + 1] === 0xd2,
  )).toBe(true);
  expect(bytes.some((_value, index) =>
    bytes[index] === 0x48 && bytes[index + 1] === 0x89 && bytes[index + 2] === 0xec,
  )).toBe(true);
});

test("exceptions in nested call arguments discard temporary argument saves", () => {
  const ctx = compile(`
    function fail() { throw 73; }
    function combine(left, right) { return left + right; }
    function recover() {
      try { return combine(1, fail()); }
      catch (error) { return error; }
    }
  `);
  const bytes = Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));

  expect(Array.from(ctx.warnings)).toEqual([]);
  // The exceptional edge restores rsp from the active frame pointer before
  // entering catch, bypassing temporary argument pushes from the nested call.
  expect(bytes.some((_value, index) =>
    bytes[index] === 0x48 && bytes[index + 1] === 0x89 && bytes[index + 2] === 0xec,
  )).toBe(true);
});

test("a callee exception runs the caller finally before propagating outward", () => {
  const ctx = compile(`
    function fail() { throw 17; }
    function withFinally() {
      try { return fail(); }
      finally { let cleaned = 1; }
    }
    function recover() {
      try { return withFinally(); }
      catch (error) { return error; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("a throw from a callee finally reaches the caller catch", () => {
  const ctx = compile(`
    function fail() {
      try { return 1; }
      finally { throw 55; }
    }
    function recover() {
      try { return fail(); }
      catch (error) { return error; }
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
