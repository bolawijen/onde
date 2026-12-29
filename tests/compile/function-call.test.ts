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
  const data = new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
  expect(data).toContain("string");
});

test("source typeof of a function call infers a boolean return", () => {
  const ctx = compile(`
    function enabled() { return true; }
    let kind = typeof enabled();
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
  expect(data).toContain("boolean");
});

test("source typeof call arguments lower runtime string variables", () => {
  const ctx = compile(`
    function consume(value) { return value; }
    let message = "ready";
    consume(typeof message);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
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
  const data = new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
  expect(data).toContain("string");
});

test("source typeof call arguments select a known truthy template conditional branch", () => {
  const ctx = compile(`
    function target() { return "ready"; }
    function consume(value) { return value; }
    consume(typeof (\`\${target()}\` ? "yes" : 1));
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  const data = new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
  expect(data).toContain("string");
});


test("String.startsWith folds compile-time string literals", () => {
  const ctx = compile('let matched = "onde".startsWith("on");');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("String.startsWith lowers runtime Bun.argv strings", () => {
  const ctx = compile('let matched = Bun.argv[2].startsWith("-e");');
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("runtime Bun.argv startsWith checks the supplied UTF-8 argument", async () => {
  const result = await compileAndRun(
    'console.log(Bun.argv[2].startsWith("-e"));',
    { args: ["-eval"] },
  );
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("1\n");
});

test("runtime string bindings retain startsWith after Bun.argv assignment", async () => {
  const result = await compileAndRun(
    'const value = Bun.argv[2]; console.log(value.startsWith("-e"));',
    { args: ["other"] },
  );
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("0\n");
});

test("runtime strings compare exactly with literal values", async () => {
  const matching = await compileAndRun(
    'console.log(Bun.argv[2] === "--eval");',
    { args: ["--eval"] },
  );
  const reversed = await compileAndRun(
    'console.log("--eval" === Bun.argv[2]);',
    { args: ["--eval"] },
  );
  const different = await compileAndRun(
    'console.log(Bun.argv[2] === "--eval");',
    { args: ["-e"] },
  );
  const unequal = await compileAndRun(
    'console.log(Bun.argv[2] !== "--eval");',
    { args: ["-e"] },
  );

  expect(matching.exitCode).toBe(0);
  expect(matching.stdout).toBe("1\n");
  expect(reversed.exitCode).toBe(0);
  expect(reversed.stdout).toBe("1\n");
  expect(different.exitCode).toBe(0);
  expect(different.stdout).toBe("0\n");
  expect(unequal.exitCode).toBe(0);
  expect(unequal.stdout).toBe("1\n");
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
