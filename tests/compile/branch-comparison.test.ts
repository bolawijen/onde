import { expect, test } from "bun:test";
import { Buffer } from "node:buffer";
import { compile, compileAndRun } from "../harness";

test("integer conditions branch directly from CMP to the end of the if", () => {
  for (const [operator, opcode] of [
    ["<", 0x8d], ["<=", 0x8f], [">", 0x8e], [">=", 0x8c], ["===", 0x85], ["!==", 0x84],
  ] as const) {
    const ctx = compile(`let x = 3; if (x ${operator} 42) x = 4;`);
    const code = Buffer.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
    const start = code.indexOf(Buffer.from([0x48, 0x83, 0xf8, 42, 0x0f, opcode]));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start + 10 + code.readInt32LE(start + 6)).toBe(code.length);
    expect(code.includes(Buffer.from([0x48, 0x83, 0xf8, 0]))).toBe(false);
  }
});

test("loop comparisons handle continue, break and a following statement", async () => {
  const result = await compileAndRun(`
    let i = 0;
    let limit = 4;
    while (i < limit) { i++; if (i === 2) continue; console.log(i); }
    for (; i > 0; i--) { if (i === 2) break; console.log(i); }
    do { i++; if (i === 3) continue; } while (i < limit);
    console.log(i);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "1\n3\n4\n4\n3\n4\n", stderr: "" });
});

test("comparisons used as values remain normalized across nested conditions", async () => {
  const result = await compileAndRun(`
    let x = 65537;
    let y = 2147483648;
    console.log(x < y);
    console.log(y === x);
    console.log(x < 2147483648 ? 7 : 9);
    if ((x > 0) === (y > x)) console.log(8);
    if (x >= y || x === 65537 && y > 0) console.log(10);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "1\n0\n7\n8\n10\n", stderr: "" });
});

test("floating branches reject unordered relations and compare both signs of zero", async () => {
  const result = await compileAndRun(`
    let n = 0 / 0;
    let z = 0 / -1;
    let f = 2.5;
    if (n < f || f <= n || n > 1 || n >= 1 || n === n) console.log(0);
    if (n !== n) console.log(1);
    if (z === 0) console.log(2);
    if (f >= 2.5 && 2.5 <= f) console.log(3);
    if (f < 3) console.log(4);
    if (f > 2) console.log(5);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "1\n2\n3\n4\n5\n", stderr: "" });
});

test("logical and ternary conditions test the selected operand with its own type", async () => {
  const result = await compileAndRun(`
    let x = 1;
    let empty = "";
    let n = 0 / 0;
    if (x || empty) console.log(1);
    if (x ? 1 : empty) console.log(2);
    if (x && empty) console.log(0);
    if (n) console.log(0);
    if (!empty && !n) console.log(3);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "1\n2\n3\n", stderr: "" });
});

test("static logical operands preserve the selected type and skip side effects", async () => {
  const result = await compileAndRun(`
    function skipped() { console.log(0); return 0; }
    let a = true && "left";
    let b = false || "right";
    let c = "kept" || skipped();
    let d = 0 && skipped();
    console.log(a);
    console.log(b);
    console.log(c);
    console.log(d);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "left\nright\nkept\n0\n", stderr: "" });
});

test("a number parameter compares as an integer without retyping a shadowed float", async () => {
  const result = await compileAndRun(`
    let value = 1.5;
    function larger(value: number) {
      if (value > 2) return 1;
      return 0;
    }
    function increment(value: number) { return value + 1; }
    console.log(larger(3));
    console.log(larger(2));
    console.log(increment(3));
    console.log(value === 1.5);
  `);
  expect(result).toEqual({ exitCode: 0, stdout: "1\n0\n4\n1\n", stderr: "" });
});

test("a previous local float cannot select floating operations for a later parameter", async () => {
  const result = await compileAndRun([
    "function previous() { let value = 1.5; return value; }",
    'function format(value: number) { return `value=${value}`; }',
    "console.log(format(3));",
  ].join("\n"));
  expect(result).toEqual({ exitCode: 0, stdout: "value=3\n", stderr: "" });
});
