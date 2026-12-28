import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { build } from "../../node_modules/compiler";

async function compileTemporarySource(source: string): Promise<{
  directory: string;
  output: string;
  context: Awaited<ReturnType<typeof build>>;
}> {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-symbols-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, source);
  const context = await build(input, output);
  return { directory, output, context };
}

test("selfhost patches a call made before its function declaration", async () => {
  const result = await compileTemporarySource("later(); function later() { return 42; }");
  try {
    expect(result.context.instructs.getUint8(0)).toBe(0xe8);
    expect(result.context.instructs.getUint32(1)).toBe(5);
    expect(result.context.instructs.getUint8(10)).toBe(0xb8);
    expect(result.context.instructs.getUint8(15)).toBe(0xc3);
    expect(Bun.spawnSync([result.output]).exitCode).toBe(0);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost patches a call to a function declared earlier", async () => {
  const result = await compileTemporarySource("function ready() { return 7; } ready();");
  try {
    const operand = 12;
    const displacement = result.context.instructs.getUint32(operand);
    const relative = displacement > 0x7fffffff ? displacement - 0x1_0000_0000 : displacement;
    expect(result.context.instructs.getUint8(11)).toBe(0xe8);
    expect(operand + 4 + relative).toBe(5);
    expect(Bun.spawnSync([result.output]).exitCode).toBe(0);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost rejects an unresolved global function reference", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-unresolved-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, "missing();");
  try {
    await expect(build(input, output)).rejects.toThrow('unresolved function "missing"');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost rejects duplicate global function declarations", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-duplicate-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, "function same() {} function same() {}");
  try {
    await expect(build(input, output)).rejects.toThrow("duplicate global function declaration");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost passes a numeric argument to a forward-declared function", async () => {
  const result = await compileTemporarySource("identity(42); function identity(value: number) { return value; }");
  try {
    expect(Array.from(result.context.instructs.buffer.slice(0, 10))).toEqual([
      0xbf, 42, 0, 0, 0, 0xe8, 5, 0, 0, 0,
    ]);
    expect(Array.from(result.context.instructs.buffer.slice(15, 19))).toEqual([
      0x48, 0x89, 0xf8, 0xc3,
    ]);
    expect(Bun.spawnSync([result.output]).exitCode).toBe(0);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost passes a numeric argument to an already-declared function", async () => {
  const result = await compileTemporarySource("function identity(value: number) { return value; } identity(23);");
  try {
    expect(result.context.instructs.getUint8(9)).toBe(0xbf);
    expect(result.context.instructs.getUint8(14)).toBe(0xe8);
    const raw = result.context.instructs.getUint32(15);
    const relative = raw > 0x7fffffff ? raw - 0x1_0000_0000 : raw;
    expect(19 + relative).toBe(5);
    expect(Array.from(result.context.instructs.buffer.slice(5, 9))).toEqual([
      0x48, 0x89, 0xf8, 0xc3,
    ]);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost rejects wrong argument count for a forward function call", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-arity-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, "identity(); function identity(value: number) { return value; }");
  try {
    await expect(build(input, output)).rejects.toThrow("function argument count mismatch");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost rejects more than six register arguments", async () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-many-args-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, "identity(1, 2, 3, 4, 5, 6, 7); function identity(a: number, b: number, c: number, d: number, e: number, f: number) { return a; }");
  try {
    await expect(build(input, output)).rejects.toThrow("at most six register arguments");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost passes two numeric arguments in ABI order to a forward-declared function", async () => {
  const result = await compileTemporarySource(
    "second(42, 24); function second(first: number, last: number) { return last; }",
  );
  try {
    expect(Array.from(result.context.instructs.buffer.slice(0, 15))).toEqual([
      0xbf, 42, 0, 0, 0,
      0xbe, 24, 0, 0, 0,
      0xe8, 5, 0, 0, 0,
    ]);
    expect(Array.from(result.context.instructs.buffer.slice(20, 24))).toEqual([
      0x48, 0x89, 0xf0, 0xc3,
    ]);
    expect(Bun.spawnSync([result.output]).exitCode).toBe(0);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost folds each numeric argument expression before assigning ABI registers", async () => {
  const result = await compileTemporarySource(
    "second(40 + 2, 20 + 4); function second(first: number, last: number) { return last; }",
  );
  try {
    expect(Array.from(result.context.instructs.buffer.slice(0, 10))).toEqual([
      0xbf, 42, 0, 0, 0,
      0xbe, 24, 0, 0, 0,
    ]);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost returns the sum of two function parameters", async () => {
  const result = await compileTemporarySource(
    "function sum(left: number, right: number) { return left + right; } sum(20, 22);",
  );
  try {
    expect(Array.from(result.context.instructs.buffer.slice(5, 12))).toEqual([
      0x48, 0x89, 0xf8, 0x48, 0x01, 0xf0, 0xc3,
    ]);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost returns the difference of two function parameters", async () => {
  const result = await compileTemporarySource(
    "function difference(left: number, right: number) { return left - right; } difference(20, 22);",
  );
  try {
    expect(Array.from(result.context.instructs.buffer.slice(5, 12))).toEqual([
      0x48, 0x89, 0xf8, 0x48, 0x29, 0xf0, 0xc3,
    ]);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});

test("selfhost returns the product of two function parameters", async () => {
  const result = await compileTemporarySource(
    "function product(left: number, right: number) { return left * right; } product(6, 7);",
  );
  try {
    expect(Array.from(result.context.instructs.buffer.slice(5, 12))).toEqual([
      0x48, 0x89, 0xf8, 0x48, 0x0f, 0xaf, 0xc6,
    ]);
    expect(result.context.instructs.getUint8(12)).toBe(0xc3);
  } finally {
    rmSync(result.directory, { recursive: true, force: true });
  }
});
