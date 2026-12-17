import { expect, test } from "bun:test";
import { compile } from "../harness";

function emittedText(source: string): { warnings: string[]; codeLength: number; data: string } {
  const ctx = compile(source);
  const data = new TextDecoder().decode(ctx.internPool.buffer.subarray(0, ctx.internPool.length));
  return { warnings: ctx.warnings, codeLength: ctx.instructs.length, data };
}

test("source throw lowers literal messages and standard error constructors", () => {
  for (const [source, message] of [
    ['throw "failed";', "failed\n"],
    ['throw new Error("failed");', "failed\n"],
    ['throw new TypeError("invalid");', "invalid\n"],
    ['throw new RangeError("outside");', "outside\n"],
  ]) {
    const result = emittedText(source);

    expect(Array.from(result.warnings)).toEqual([]);
    expect(result.codeLength).toBeGreaterThan(0);
    expect(result.data).toContain(message);
  }
});

test("source throw preserves common escaped message characters", () => {
  const result = emittedText('throw new Error("line\\nnext\\tend");');

  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.data).toContain("line\nnext\tend\n");
});

test("source throw rejects dynamic and unsupported error forms", () => {
  for (const source of [
    "throw message;",
    "throw new Error(message);",
    'throw new SyntaxError("bad");',
  ]) {
    const result = emittedText(source);

    expect(Array.from(result.warnings).some((warning) => warning.includes("ThrowStatement"))).toBe(true);
  }
});

test("source throw handles an empty message at the output boundary", () => {
  const result = emittedText('throw new Error("");');

  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.data).toContain("\n");
  expect(result.codeLength).toBeGreaterThan(0);
});

test("source throw decodes hexadecimal, Unicode, and identity escapes", () => {
  const result = emittedText('throw new Error("\\x41\\u0042\\u{1F600}\\q");');

  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.data).toContain("AB😀q\n");
});

test("source throw rejects malformed hexadecimal and Unicode escapes", () => {
  for (const source of [
    'throw new Error("\\x4");',
    'throw new Error("\\u12ZZ");',
    'throw new Error("\\u{110000}");',
    'throw new Error("\\01");',
  ]) {
    const result = emittedText(source);

    expect(Array.from(result.warnings).some((warning) => warning.includes("ThrowStatement"))).toBe(true);
  }
});


test("source throw resolves compile-time string identifiers", () => {
  const result = emittedText('const message = "from local"; throw message;');

  expect(Array.from(result.warnings)).toEqual([]);
  expect(result.data).toContain("from local\\n");
});

test("source throw prints a runtime argv string without a static message", () => {
  for (const source of [
    "const message = Bun.argv[2]; throw message;",
    "const message = Bun.argv[2]; throw new Error(message);",
  ]) {
    const ctx = compile(source);
    const code = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(code.length).toBeGreaterThan(0);
    // The runtime string path emits a stderr write syscall.
    expect(code.some((byte, index) =>
      byte === 0xb8 && code[index + 1] === 1 &&
      code[index + 2] === 0 && code[index + 3] === 0 && code[index + 4] === 0,
    )).toBe(true);
    expect(code.some((byte, index) =>
      byte === 0x0f && code[index + 1] === 0x05,
    )).toBe(true);
  }
});