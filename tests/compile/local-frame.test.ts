import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";

function includesBytes(bytes: Uint8Array, needle: number[]): boolean {
  for (let start = 0; start <= bytes.length - needle.length; start++) {
    let matches = true;
    for (let i = 0; i < needle.length; i++) {
      if (bytes[start + i] !== needle[i]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

test("function frame prologue saves all callee-saved registers and epilogue restores them", () => {
  const ctx = compile(`
    function frame(value) {
      if (value) return value;
      return 0;
    }
    let result = frame(1);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];

  expect(includesBytes(bytes.subarray(entry), [
    0x55, 0x48, 0x89, 0xe5, 0x53,
    0x41, 0x54, 0x41, 0x55, 0x41, 0x56, 0x41, 0x57,
  ])).toBe(true);

  expect(includesBytes(bytes.subarray(entry), [
    0x41, 0x5f, 0x41, 0x5e, 0x41, 0x5d, 0x41, 0x5c, 0x5b, 0x5d, 0xc3,
  ])).toBe(true);
});

test("function bindings beyond the register pool use rbp-relative spill slots", async () => {
  const source = [
    "function many() {",
    "  let a = 1;",
    "  let b = 2;",
    "  let c = 3;",
    "  let d = 4;",
    "  let e = 5;",
    "  let f = 6;",
    "  let g = 7;",
    "  let h = 8;",
    "  h += g;",
    "  return h;",
    "}",
    "console.log(many());",
  ].join("\n");
  const ctx = compile(source);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(5);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(3);
  expect(ctx.funcRegisterAllocations[0].frameSpillSlots).toBe(3);

  const result = await compileAndRun(source);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("15\n");
});

test("function register homes remain distinct across nested shadowing", async () => {
  const source = [
    "function shadow(value) {",
    "  let result = value;",
    "  if (true) {",
    "    let value = 9;",
    "    result = value;",
    "  }",
    "  return result + value;",
    "}",
    "let output = shadow(3);",
  ].join("\n");
  const ctx = compile(source);

  expect(Array.from(ctx.warnings)).toEqual([]);
  const allocation = ctx.funcRegisterAllocations[0];
  expect(allocation.registers.size).toBe(3);
  expect(allocation.spillSlots.size).toBe(0);
  expect(new Set(allocation.registers.values()).size).toBe(3);

  const runSource = [
    "function shadow(value) {",
    "  let result = value;",
    "  if (true) {",
    "    let value = 9;",
    "    result = value;",
    "  }",
    "  return result + value;",
    "}",
    "console.log(shadow(3));",
  ].join("\n");
  const result = await compileAndRun(runSource);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("12\n");
});

test("function frame capacity counts local declarations rather than expression nodes", () => {
  const ctx = compile(`
    function compact() {
      let value = 1;
      return value + 2 + 3 + 4 + 5 + 6 + 7 + 8;
    }
    let result = compact();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBe(1);
});

test("function frame capacity covers one hundred local bindings", () => {
  const declarations = Array.from({ length: 100 }, (_, index) =>
    `let value${index} = ${index};`
  ).join("\n");
  const ctx = compile(`
    function many() {
      ${declarations}
      return value99;
    }
    let result = many();
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcLocalCounts[0]).toBeGreaterThanOrEqual(100);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const entry = ctx.funcOffsets[0];
  expect(Array.from(bytes.subarray(entry, entry + 4))).toEqual([0x55, 0x48, 0x89, 0xe5]);
});

test("function local array and object pointers can be read independently", () => {
  const array = compile(`
    function arrayValue() {
      let values = [3, 4];
      return values[1];
    }
    let result = arrayValue();
  `);
  expect(Array.from(array.warnings)).toEqual([]);

  const object = compile(`
    function objectValue() {
      let item = { count: 5 };
      return item.count;
    }
    let result = objectValue();
  `);
  expect(Array.from(object.warnings)).toEqual([]);
});

test("function array pointers use allocated register homes", () => {
  const ctx = compile([
    "function arrayValue() {",
    "  let values = [3, 4];",
    "  return values[1];",
    "}",
    "let result = arrayValue();",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(1);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(0);
});

test("function typed-array pointers use allocated register homes", () => {
  const ctx = compile([
    "function bytesValue() {",
    "  let bytes = new Uint8Array(4);",
    "  return 0;",
    "}",
    "let result = bytesValue();",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(1);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(0);
});

test("function object pointers use allocated register homes", () => {
  const ctx = compile([
    "function objectValue() {",
    "  let item = { count: 5 };",
    "  return item.count;",
    "}",
    "let result = objectValue();",
  ].join("\n"));

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcRegisterAllocations[0].registers.size).toBe(1);
  expect(ctx.funcRegisterAllocations[0].spillSlots.size).toBe(0);
});

test("module function expressions receive independent function frames", () => {
  const ctx = compile(`
    const calculate = function(value: number) {
      let a = 1;
      let b = 2;
      let c = 3;
      let d = 4;
      let e = 5;
      let f = 6;
      let g = 7;
      switch (value) {
        case 1: return a + b + c + d + e + f + g;
        default: return value;
      }
    };
    let result = calculate(1);
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcIdentifierIndexes).toHaveLength(1);
  expect(ctx.funcParamCounts).toEqual([1]);
  expect(ctx.funcLocalCounts[0]).toBe(7);
  expect(ctx.funcControlFlowSlotCounts[0]).toBe(1);
  expect(ctx.funcOffsets[0]).toBeGreaterThan(0);
});


test("module function expressions execute with their own locals and switch state", async () => {
  const result = await compileAndRun(`
    const calculate = function(value: number, fallback = 2): number {
      let a = 1;
      let b = 2;
      let c = 3;
      let d = 4;
      let e = 5;
      let f = 6;
      let g = 7;
      switch (value) {
        case 1: return a + b + c + d + e + f + g + fallback;
        default: return value;
      }
    };
    console.log(calculate(1));
    console.log(calculate(0, 9));
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout.trimEnd().split(/\r?\n/)).toEqual(["30", "0"]);
});


test("function frames bind stack-passed parameters beside local slots", async () => {
  const result = await compileAndRun(`
    function sum(a: number, b: number, c: number, d: number,
                 e: number, f: number, g: number, h: number) {
      let first = a + b + c + d;
      let second = e + f + g + h;
      return first + second;
    }
    console.log(sum(1, 2, 3, 4, 5, 6, 7, 8));
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("36\n");
});


test("module arrow frames apply default parameters before local execution", async () => {
  const result = await compileAndRun(`
    const calculate = (value = 7) => {
      let first = value + 1;
      let second = first * 2;
      return second;
    };
    console.log(calculate());
    console.log(calculate(4));
  `);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("16\n10\n");
});



test("function register allocation keeps globals in their data slots", async () => {
  const source = [
    "let total = 4;",
    "function update() {",
    "  let increment = 3;",
    "  total += increment;",
    "  return total;",
    "}",
    "console.log(update());",
    "console.log(total);",
  ].join("\n");
  const result = await compileAndRun(source);

  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  expect(result.stdout).toBe("7\n7\n");
});
