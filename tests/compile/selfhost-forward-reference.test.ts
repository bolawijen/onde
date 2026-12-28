import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { build } from "../../node_modules/compiler";

function compileTemporarySource(source: string): { directory: string; output: string; context: ReturnType<typeof build> } {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-symbols-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, source);
  const context = build(input, output);
  return { directory, output, context };
}

test("selfhost patches a call made before its function declaration", () => {
  const result = compileTemporarySource("later(); function later() { return 42; }");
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

test("selfhost patches a call to a function declared earlier", () => {
  const result = compileTemporarySource("function ready() { return 7; } ready();");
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

test("selfhost rejects an unresolved global function reference", () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-unresolved-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, "missing();");
  try {
    expect(() => build(input, output)).toThrow('unresolved function "missing"');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("selfhost rejects duplicate global function declarations", () => {
  const directory = mkdtempSync(join(tmpdir(), "onde-selfhost-duplicate-"));
  const input = join(directory, "entry.ts");
  const output = join(directory, "entry");
  writeFileSync(input, "function same() {} function same() {}");
  try {
    expect(() => build(input, output)).toThrow("duplicate global function declaration");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
