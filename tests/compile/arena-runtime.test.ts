import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compile } from "../harness";
import { arenaRunSource } from "../../arena/result-validation";

const arena = join(import.meta.dir, "../../arena");
const manifest = JSON.parse(readFileSync(join(arena, "manifest.json"), "utf8"));

// Check just the result expression. Printing an integer also emits IDIV.
// Integer operations read the right operand from its R14 home.
for (const [name, opcode] of Object.entries({
  add: "4c01f0", subtract: "4c29f0", multiply: "490fafc6",
  divide: "f2400f5ec1", modulo: "49f7fa4889d0", float: "f2400f58c1",
  "bitwise-and": "4421f0", "bitwise-or": "4409f0", "bitwise-xor": "4431f0",
})) {
  test("Arena emits runtime arithmetic for " + name, () => {
    const file = name + "-runtime.ts";
    const entry = manifest.cases.find((item: { file: string }) => item.file === file);
    expect(entry.resultType).toBe("direct");
    expect(entry.probeOutput).toBeDefined();
    expect(entry.probeOutput).not.toBe(entry.expectedOutput);
    const source = readFileSync(join(arena, "cases", file), "utf8");
    expect(source).toContain("console.log(result)");
    const start = compile(source.split("const result")[0]).instructs.length;
    const { instructs } = compile(source.split("console.log")[0]);
    const expression = Buffer.from(instructs.buffer.subarray(start, instructs.length));
    expect(expression.includes(Buffer.from(opcode, "hex"))).toBe(true);
  });
}

test("Arena throughput keeps the multiply and add inside the native loop", () => {
  const source = readFileSync(join(arena, "cases/multiply-add-throughput.ts"), "utf8");
  const { instructs } = compile(source.split("console.log")[0]);
  const code = Buffer.from(instructs.buffer.subarray(0, instructs.length));
  const multiply = code.indexOf(Buffer.from("486bc01f", "hex")); // imul rax, rax, 31
  const add = code.indexOf(Buffer.from("4c01f0", "hex"), multiply);
  const jump = code.indexOf(0xe9, add);
  expect(multiply).toBeGreaterThanOrEqual(0);
  expect(add).toBeGreaterThan(multiply);
  expect(jump).toBeGreaterThan(add);
  const target = jump + 5 + code.readInt32LE(jump + 1);
  expect(target).toBeGreaterThanOrEqual(0);
  expect(target).toBeLessThanOrEqual(multiply);
});

function countMultiplyBy31(code: Buffer): number {
  let count = 0;
  for (let index = 0; index + 3 < code.length; index++) {
    const rex = code[index];
    if (rex >= 0x48 && rex <= 0x4f && code[index + 1] === 0x6b &&
        (code[index + 2] & 0xc0) === 0xc0 && code[index + 3] === 31)
      count++;
  }
  return count;
}

test("Arena benchmark keeps computed results observable", () => {
  const cases = [
    ["add.ts", "number"],
    ["multiply.ts", "number"],
    ["concat.ts", "string"],
  ] as const;
  for (const [file, kind] of cases) {
    const source = readFileSync(join(arena, "cases", file), "utf8");
    expect(arenaRunSource(source, kind, "benchmark")).toContain("console.log(result)");
  }
});

test("Arena throughput injects an in-process monotonic timer", () => {
  const source = readFileSync(join(arena, "cases/multiply-add-throughput.ts"), "utf8");
  const timed = arenaRunSource(source, "direct", "benchmark", "onde", true);
  expect(timed).toContain("const __arenaElapsed = Bun.nanoseconds() - __arenaStart;");
  expect(() => compile(timed)).not.toThrow();
  expect(arenaRunSource(source, "direct", "benchmark", "bun-run", true))
    .toContain("performance.now()");
});

test("Arena four-accumulator workload emits four multiply-add chains", () => {
  const source = readFileSync(join(arena, "cases/multiply-add-throughput-4.ts"), "utf8");
  const { instructs } = compile(source.split("console.log")[0]);
  const code = Buffer.from(instructs.buffer.subarray(0, instructs.length));
  expect(countMultiplyBy31(code)).toBe(4);
  expect(code.includes(0xe9)).toBe(true);
});

test("Arena eight-accumulator workload emits eight multiply-add chains", () => {
  const source = readFileSync(join(arena, "cases/multiply-add-throughput-8.ts"), "utf8");
  const { instructs } = compile(source.split("console.log")[0]);
  const code = Buffer.from(instructs.buffer.subarray(0, instructs.length));
  expect(countMultiplyBy31(code)).toBe(8);
  expect(code.includes(0xe9)).toBe(true);
});

test("Arena latency arithmetic and concatenation use runtime input", () => {
  const cases = ["add.ts", "multiply.ts", "concat.ts"];
  for (const file of cases) {
    const entry = manifest.cases.find((item: { file: string }) => item.file === file);
    const source = readFileSync(join(arena, "cases", file), "utf8");
    expect(entry.resultType).toBe("direct");
    expect(entry.probeOutput).toBeDefined();
    expect(entry.probeOutput).not.toBe(entry.expectedOutput);
    expect(source).toContain('readFileSync("/tmp/onde-arena-arithmetic.txt", "utf8")');
    expect(source).toContain("console.log(result)");
  }
});
