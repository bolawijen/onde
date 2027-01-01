// Function-call compile coverage will live here when the frontend path is enabled.

import { test, expect } from "bun:test";
import { compile, compileAndRun } from "../harness";

test("bare function return writes the undefined value to rax", () => {
  const ctx = compile("function empty() { return; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const zeroReturn = bytes.some((byte, index) =>
    byte === 0xb8 &&
    bytes[index + 1] === 0 &&
    bytes[index + 2] === 0 &&
    bytes[index + 3] === 0 &&
    bytes[index + 4] === 0
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(zeroReturn).toBe(true);
});

test("function return expression writes its value to rax before the epilogue", () => {
  const ctx = compile("function answer() { return 42; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const returnValue = bytes.some((byte, index) =>
    byte === 0xb8 &&
    bytes[index + 1] === 42 &&
    bytes[index + 2] === 0 &&
    bytes[index + 3] === 0 &&
    bytes[index + 4] === 0
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(returnValue).toBe(true);
  expect(bytes).toContain(0xc3);
});

test("function return lowers a binary expression into an arithmetic result before returning", () => {
  const ctx = compile("function sum() { let value = 20; return value + 22; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const hasImmediateAdd = bytes.some((byte, index) =>
    (byte === 0x48 || byte === 0x49) &&
    (bytes[index + 1] === 0x83 || bytes[index + 1] === 0x81)
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasImmediateAdd).toBe(true);
  expect(bytes).toContain(0xc3);
});

test("function return expression supports a computed local identifier", () => {
  const ctx = compile("function increment(value) { let result = value + 1; return result; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes).toContain(0xc3);
  expect(bytes.length).toBeGreaterThan(10);
});

test("function return expression forwards a nested user-call result", () => {
  const ctx = compile(`
    function answer() { return 42; }
    function wrapper() { return answer(); }
  `);
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];
  const hasRelativeCall = bytes.some((byte, index) => byte === 0xe8 && index + 4 < bytes.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasRelativeCall).toBe(true);
  expect(bytes.filter((byte) => byte === 0xc3).length).toBeGreaterThanOrEqual(2);
});

test("function return expression supports a property access", () => {
  const ctx = compile("function read() { let record = { value: 42 }; return record.value; }");
  const bytes = [...ctx.instructs.buffer.subarray(0, ctx.instructs.length)];

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes).toContain(0xc3);
  expect(bytes.length).toBeGreaterThan(10);
});

test("source typeof of a function call infers a string return", () => {
  const ctx = compile(`
    function label() { return "ready"; }
    let kind = typeof label();
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.dataPool.buffer.subarray(0, ctx.dataPool.length));
  expect(data).toContain("string");
});

test("source typeof of a function call infers a boolean return", () => {
  const ctx = compile(`
    function enabled() { return true; }
    let kind = typeof enabled();
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.dataPool.buffer.subarray(0, ctx.dataPool.length));
  expect(data).toContain("boolean");
});

test("source typeof call arguments lower runtime string variables", () => {
  const ctx = compile(`
    function consume(value) { return value; }
    let message = "ready";
    consume(typeof message);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.dataPool.buffer.subarray(0, ctx.dataPool.length));
  expect(data).toContain("string");
});

test("source typeof call arguments classify aliased runtime string variables", () => {
  const ctx = compile(`
    function consume(value) { return value; }
    let original = "ready";
    let message = original;
    consume(typeof message);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.dataPool.buffer.subarray(0, ctx.dataPool.length));
  expect(data).toContain("string");
});

test("source typeof call arguments select a known truthy conditional branch", () => {
  const ctx = compile(`
    function consume(value) { return value; }
    consume(typeof (true ? "yes" : 1));
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.dataPool.buffer.subarray(0, ctx.dataPool.length));
  expect(data).toContain("string");
});


test("String.startsWith folds compile-time string literals", () => {
  const ctx = compile('let matched = "onde".startsWith("on");');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("String.startsWith folds a constant string binding", () => {
  const ctx = compile('const value = "onde"; let matched = value.startsWith("on");');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("typed string parameters use the shared startsWith path", async () => {
  const result = await compileAndRun(`
    function hasPrefix(value: string) {
      if (!value.startsWith("on")) process.exit(1);
    }
    hasPrefix("onde");
  `);
  expect(result.exitCode).toBe(0);
});

test("String.startsWith lowers runtime Bun.argv strings", () => {
  const ctx = compile('let matched = Bun.argv[2].startsWith("-e");');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("runtime Bun.argv startsWith checks the supplied UTF-8 argument", async () => {
  const result = await compileAndRun(
    'if (!Bun.argv[2].startsWith("-e")) process.exit(1);',
    { args: ["-eval"] },
  );
  expect(result.exitCode).toBe(0);
});

test("runtime string bindings retain startsWith after Bun.argv assignment", async () => {
  const result = await compileAndRun(
    'const value = Bun.argv[2]; if (value.startsWith("-e")) process.exit(1);',
    { args: ["other"] },
  );
  expect(result.exitCode).toBe(0);
});

test("runtime string equals a matching literal", async () => {
  const result = await compileAndRun(
    'if (!(Bun.argv[2] === "--eval")) process.exit(1);',
    { args: ["--eval"] },
  );
  expect(result.exitCode).toBe(0);
});

test("literal equals a matching runtime string", async () => {
  const result = await compileAndRun(
    'if (!("--eval" === Bun.argv[2])) process.exit(1);',
    { args: ["--eval"] },
  );
  expect(result.exitCode).toBe(0);
});

test("runtime string does not equal a different literal", async () => {
  const result = await compileAndRun(
    'if (Bun.argv[2] === "--eval") process.exit(1);',
    { args: ["-e"] },
  );
  expect(result.exitCode).toBe(0);
});

test("runtime string inequality matches a different literal", async () => {
  const result = await compileAndRun(
    'if (!(Bun.argv[2] !== "--eval")) process.exit(1);',
    { args: ["-e"] },
  );
  expect(result.exitCode).toBe(0);
});

test("CLI inline invocation helper lowers a runtime argv prefix", () => {
  const ctx = compile(`
      function isInlineInvocation(): boolean { return Bun.argv[2].startsWith("-e") || Bun.argv[2] === "--eval"; }
      const out = isInlineInvocation() ? Bun.argv[5] : Bun.argv[4];
      if (isInlineInvocation()) {
        let sourcePath = "inline.ts";
        let sourceText = Bun.argv[3];
      }
    `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.callFuncs).toHaveLength(2);
});

test("runtime string equality compares UTF-8 contents and handles missing arguments", async () => {
  const result = await compileAndRun(`
    function equal(a: string, b: string) { return a === b; }
    if (!equal(Bun.argv[2], Bun.argv[3])) process.exit(1);
    if (equal(Bun.argv[2], Bun.argv[4])) process.exit(2);
    if (!(Bun.argv[4] !== Bun.argv[2])) process.exit(3);
    if (equal(Bun.argv[5], Bun.argv[6])) process.exit(4);
    if (equal(Bun.argv[6], Bun.argv[5])) process.exit(5);
    if (!equal(Bun.argv[6], Bun.argv[7])) process.exit(6);
  `, { args: ["héllo", "héllo", "héll", ""] });
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
});

test("contextual type and from names remain values beside a type declaration", async () => {
  const result = await compileAndRun(`
    type Label = string;
    function choose(type: string, from: number) {
      if (type === "next") return from + 1;
      return from;
    }
    let type = 7;
    type = choose("next", type);
    console.log(type);
  `);
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("8\n");
});

test("function parameter ranges index the canonical parameter name table", () => {
  const ctx = compile("function first(left, right) { return left; } function second(item) { return item; }");
  expect(ctx.funcParamStarts).toEqual([0, 2]);
  expect(ctx.funcParamCounts).toEqual([2, 1]);
  expect(ctx.functionParameterNameIds).toHaveLength(3);
  expect("funcParamNames" in ctx).toBe(false);
});
