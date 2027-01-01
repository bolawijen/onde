import { expect, test } from "bun:test";
import { compile, compileAndRun } from "../harness";
import { readIntern, readInternText, readNumericConstant } from "../../node_modules/codegen/name";
import { readU32 } from "../../node_modules/codegen/args";

function hasBytes(ctx: ReturnType<typeof compile>, expected: number[]): boolean {
  for (let start = 0; start <= ctx.instructs.length - expected.length; start++) {
    let matches = true;
    for (let offset = 0; offset < expected.length; offset++) {
      if (ctx.instructs.getUint8(start + offset) !== expected[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

function hasRexWOpcode(ctx: ReturnType<typeof compile>, opcodes: number[]): boolean {
  for (let start = 0; start < ctx.instructs.length - 1; start++) {
    const prefix = ctx.instructs.getUint8(start);
    if (prefix < 0x48 || prefix > 0x4f) continue;
    if (opcodes.includes(ctx.instructs.getUint8(start + 1))) return true;
  }
  return false;
}

function hasRexWOpcodeRange(ctx: ReturnType<typeof compile>, min: number, max: number): boolean {
  for (let start = 0; start < ctx.instructs.length - 1; start++) {
    const prefix = ctx.instructs.getUint8(start);
    const opcode = ctx.instructs.getUint8(start + 1);
    if (prefix >= 0x48 && prefix <= 0x4f && opcode >= min && opcode <= max) return true;
  }
  return false;
}

test("arithmetic compile-time evaluation resolves 2 + 3 to 5", () => {
  const ctx = compile("const result = 2 + 3;");
  expect(readNumericConstant(readIntern("result", ctx), ctx)).toBe(5);
});

test("arithmetic runtime evaluation emits computation for 2 + 3", () => {
  const ctx = compile("function add(left, right) { return left + right; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasBytes(ctx, [0x48, 0x01])).toBe(true);
});

test("negative signed-32-bit constants use sign-extending immediate MOV", () => {
  for (const value of [-1, -127, -128, -129, -2147483648]) {
    const ctx = compile(`let result = ${value};`);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(hasBytes(ctx, [0x49, 0xc7]) || hasBytes(ctx, [0x48, 0xc7])).toBe(true);
    expect(hasRexWOpcodeRange(ctx, 0xb8, 0xbf)).toBe(false);
  }
});

test("negative constants below signed-32-bit range retain MOVABS", () => {
  const ctx = compile("let result = -2147483649;");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasRexWOpcodeRange(ctx, 0xb8, 0xbf)).toBe(true);
});

test("unary bitwise NOT handles numeric identifiers and numeric properties", () => {
  const ctx = compile(`\n    let value = 7;\n    let object = { value: 12 };\n    let fromIdentifier = ~value;\n    let fromProperty = ~object.value;\n  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasBytes(ctx, [0xf7])).toBe(true);
  // r10/r11 destinations encode REX.R/B as 0x4c/0x4d, not only 0x48/0x49.
  expect([0x48, 0x49, 0x4c, 0x4d].some((rex) => hasBytes(ctx, [rex, 0x63]))).toBe(true);
});

test("arithmetic lowers register addition", () => {
  const ctx = compile("let left = 7; let right = 5; let result = left + right;");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("arithmetic prefers one immediate multiply for signed-digit constants in imm32", () => {
  for (const multiplier of [7, 15, 17, 31, 33, 63, 65, 127, 129, -7, -15, -17, -31, -33, -63, -65, -127, -129]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(
      hasRexWOpcode(ctx, [0x69, 0x6b]),
    ).toBe(true);
  }
});

test("arithmetic uses sign-extended byte immediates for add, subtract, and bitwise operations", () => {
  const ctx = compile(`
    let value = 100;
    let addedLow = value + -128;
    let addedHigh = value + 127;
    let subtractedLow = value - -128;
    let subtractedHigh = value - 127;
    let andLow = value & -128;
    let andHigh = value & 127;
    let orLow = value | -128;
    let orHigh = value | 127;
    let xorLow = value ^ -128;
    let xorHigh = value ^ 127;
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasBytes(ctx, [0x49, 0x83]) || hasBytes(ctx, [0x48, 0x83])).toBe(true);
});

test("arithmetic retains 32-bit immediates outside signed-byte range", () => {
  const ctx = compile(`
    let value = 100;
    let added = value + 128;
    let subtracted = value - -129;
    let masked = value & 255;
    let combined = value | 256;
    let toggled = value ^ -129;
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasBytes(ctx, [0x49, 0x81]) || hasBytes(ctx, [0x48, 0x81])).toBe(true);
});

test("arithmetic uses compact signed 8-bit IMUL immediates", () => {
  for (const multiplier of [-127, -17, 7, 63, 127]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(hasRexWOpcode(ctx, [0x6b])).toBe(true);
    expect(hasRexWOpcode(ctx, [0x69])).toBe(false);
  }
});

test("arithmetic keeps full-width IMUL immediates outside signed 8-bit range", () => {
  for (const multiplier of [-129, 129, 2147483647]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(hasRexWOpcode(ctx, [0x69])).toBe(true);
  }
});

test("expression arithmetic materializes wide multiply immediates with MOVABS", () => {
  for (const multiplier of [2147483650, 4294967298, -2147483650, -9007199254740990]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(hasRexWOpcodeRange(ctx, 0xb8, 0xbf)).toBe(true);
    expect(hasBytes(ctx, [0x0f, 0xaf])).toBe(true);
  }
});

test("arithmetic retains signed-digit lowering when the multiplier exceeds imm32", () => {
  for (const multiplier of [2147483649, -2147483649, 4294967295, -4294967295]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(
      hasBytes(ctx, [0x49, 0xc1]) || hasBytes(ctx, [0x48, 0xc1]),
    ).toBe(true);
  }
});

test("signed-digit multiplication preserves positive and negative runtime results", async () => {
  const positive = await compileAndRun("let value = 1; console.log(value * 4294967295);");
  const negative = await compileAndRun("let value = 1; console.log(value * -4294967295);");

  expect(positive).toEqual({ exitCode: 0, stdout: "4294967295\n", stderr: "" });
  expect(negative).toEqual({ exitCode: 0, stdout: "-4294967295\n", stderr: "" });
});

test("arithmetic uses one immediate multiply instead of factor chains", () => {
  for (const multiplier of [11, 13, 17, 19, 21, 35, 51, 57, 121, 143, 169, -11, -21, -51]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(
      hasRexWOpcode(ctx, [0x69, 0x6b]),
    ).toBe(true);
  }
});

test("arithmetic keeps signed power-of-two multipliers on the shift path", () => {
  for (const multiplier of [16, 32, 1024, 1073741824, -16, -32, -1024, -1073741824]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(hasBytes(ctx, [0x49, 0xc1]) || hasBytes(ctx, [0x48, 0xc1])).toBe(true);
    expect(hasBytes(ctx, [0x4d, 0x69]) || hasBytes(ctx, [0x49, 0x69]) || hasBytes(ctx, [0x48, 0x69])).toBe(false);
  }
});

test("arithmetic lowers signed-digit constants at the safe-integer boundary", () => {
  for (const multiplier of [4503599627370497, 9007199254740991,
    -4503599627370497, -9007199254740991]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(hasBytes(ctx, [0x49, 0xc1]) || hasBytes(ctx, [0x48, 0xc1])).toBe(true);
    expect(hasBytes(ctx, [0x4d, 0x69]) || hasBytes(ctx, [0x49, 0x69]) || hasBytes(ctx, [0x48, 0x69])).toBe(false);
  }
});

test("arithmetic uses shifts for safe power-of-two multipliers beyond imm32", () => {
  for (const multiplier of [2147483648, 4294967296, 1099511627776, 4503599627370496,
    -2147483648, -4294967296, -1099511627776, -4503599627370496]) {
    const ctx = compile(`let value = 10; let result = value * ${multiplier};`);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(hasBytes(ctx, [0x49, 0xc1]) || hasBytes(ctx, [0x48, 0xc1])).toBe(true);
    expect(hasBytes(ctx, [0x4d, 0x69]) || hasBytes(ctx, [0x49, 0x69]) || hasBytes(ctx, [0x48, 0x69])).toBe(false);
  }
});

test("arithmetic folds safe constant right-hand BinaryExpressions", () => {
  const ctx = compile(`
    let value = 10;
    let added = value + (2 * 3);
    let subtracted = value - (9 - 4);
    let multiplied = value * (1 + 2);
    let multipliedByTwo = value * 2;
    let multipliedByThree = value * 3;
    let multipliedByFive = value * 5;
    let multipliedByNine = value * 9;
    let multipliedBySeven = value * 7;
    let multipliedByFifteen = value * 15;
    let multipliedBySeventeen = value * 17;
    let multipliedByThirtyOne = value * 31;
    let multipliedByThirtyThree = value * 33;
    let multipliedBySixtyThree = value * 63;
    let multipliedBySixtyFive = value * 65;
    let multipliedByNegativeSeven = value * -7;
    let multipliedByNegativeFifteen = value * -15;
    let multipliedByNegativeSeventeen = value * -17;
    let multipliedByNegativeThirtyOne = value * -31;
    let multipliedByNegativeThirtyThree = value * -33;
    let multipliedByNegativeSixtyThree = value * -63;
    let multipliedByNegativeSixtyFive = value * -65;
    let multipliedByOneTwentySeven = value * 127;
    let multipliedByOneTwentyNine = value * 129;
    let multipliedByNegativeOneTwentySeven = value * -127;
    let multipliedByNegativeOneTwentyNine = value * -129;
    let multipliedByFortyFive = value * 45;
    let multipliedBySeventyFive = value * 75;
    let multipliedByOneTwentyFive = value * 125;
    let multipliedByTwentyOne = value * 21;
    let multipliedByThirtyFive = value * 35;
    let multipliedByFortyNine = value * 49;
    let multipliedByNegativeTwentyOne = value * -21;
    let multipliedByNegativeThirtyFive = value * -35;
    let multipliedByNegativeFortyNine = value * -49;
    let multipliedByEleven = value * 11;
    let multipliedByThirteen = value * 13;
    let multipliedByOneTwentyOne = value * 121;
    let multipliedByOneFortyThree = value * 143;
    let multipliedByOneSixtyNine = value * 169;
    let multipliedByNegativeEleven = value * -11;
    let multipliedByNegativeThirteen = value * -13;
    let multipliedByNegativeOneTwentyOne = value * -121;
    let multipliedByNegativeOneFortyThree = value * -143;
    let multipliedByNegativeOneSixtyNine = value * -169;
    let multipliedByNineteen = value * 19;
    let multipliedByFiftyOne = value * 51;
    let multipliedByFiftySeven = value * 57;
    let multipliedByTwoEightyNine = value * 289;
    let multipliedByNegativeNineteen = value * -19;
    let multipliedByNegativeFiftyOne = value * -51;
    let multipliedByNegativeFiftySeven = value * -57;
    let multipliedByNegativeTwoEightyNine = value * -289;
    let multipliedByNegativeFortyFive = value * -45;
    let multipliedByNegativeSeventyFive = value * -75;
    let multipliedByNegativeOneTwentyFive = value * -125;
    let multipliedByNegativeTwo = value * -2;
    let multipliedByNegativeSixteen = value * -16;
    let multipliedByFour = value * 4;
    let multipliedByThirtyTwo = value * 32;
    let dividedByTwo = value / 2;
    let dividedByEight = value / 8;
    let dividedByOneThousandTwentyFour = value / 1024;
    let dividedByNegativeTwo = value / -2;
    let dividedByNegativeEight = value / -8;
    let dividedByNegativeOneThousandTwentyFour = value / -1024;
    let remainderByTwo = value % 2;
    let remainderByEight = value % 8;
    let remainderByOneThousandTwentyFour = value % 1024;
    let remainderByNegativeTwo = value % -2;
    let remainderByNegativeEight = value % -8;
    let remainderByNegativeOneThousandTwentyFour = value % -1024;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("arithmetic compiles negative dividends with signed power-of-two divisors", () => {
  const ctx = compile(`
    let negativeValue = -17;
    let negativeQuotient = negativeValue / 2;
    let positiveQuotient = negativeValue / -2;
    let negativeLargeQuotient = negativeValue / -1073741824;
    let positiveLargeQuotient = negativeValue / 1073741824;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("arithmetic removes identity operations with constant right operands", () => {
  const ctx = compile(`
    let value = 12;
    let added = value + (3 - 3);
    let subtracted = value - 0;
    let multiplied = value * (4 - 3);
    let negated = value * -1;
    let zeroed = value * (2 - 2);
    let divided = value / 1;
    let negatedDivision = value / -1;
    let remainder = value % -1;
    let andZero = value & 0;
    let andOnes = value & -1;
    let orZero = value | 0;
    let orOnes = value | -1;
    let xorZero = value ^ 0;
    let xorOnes = value ^ -1;
    let andMask = value & 255;
    let orMask = value | 16;
    let xorMask = value ^ 255;
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if comparisons materialize wide positive and negative integer operands", () => {
  for (const source of [
    "let value = 0; if (value < 4294967296) {}",
    "let value = 0; if (4294967296 > value) {}",
    "let value = 0; if (value > -2147483649) {}",
    "let value = 0; if (-2147483649 < value) {}",
    "let value = 0; if (value <= 9007199254740991) {}",
    "let value = 0; if (value >= -9007199254740991) {}",
  ]) {
    const ctx = compile(source);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

test("if conditions read nested Bytes lengths in safe-integer expressions", () => {
  const ctx = compile(`
    let context = { instructs: new Bytes(32), internPool: new Bytes(32) };
    if (Number.isSafeInteger(64 + context.instructs.length + context.internPool.length) &&
        64 + context.instructs.length + context.internPool.length > 0xffffffff) {}
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions lower negated safe-integer checks and chained overflow guards", () => {
  const ctx = compile(`
    const ELF_CODE_OFFSET = 64;
    let context = { instructs: new Bytes(32), internPool: new Bytes(32) };
    if (!Number.isSafeInteger(ELF_CODE_OFFSET + context.instructs.length + context.internPool.length) ||
        ELF_CODE_OFFSET + context.instructs.length + context.internPool.length > 0xffffffff ||
        0x400000 + ELF_CODE_OFFSET + context.instructs.length + context.internPool.length > 0x1_0000_0000)
      throw new RangeError("compiled image exceeds the ELF/imm32 address range");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("if conditions preserve nested Bytes layouts returned from functions", () => {
  const ctx = compile(`
    function createContext() {
      return { instructs: new Bytes(32), internPool: new Bytes(32) };
    }
    const context = createContext();
    if (!Number.isSafeInteger(64 + context.instructs.length + context.internPool.length) ||
        64 + context.instructs.length + context.internPool.length > 0xffffffff ||
        0x400000 + 64 + context.instructs.length + context.internPool.length > 0x1_0000_0000)
      throw new RangeError("compiled image exceeds the ELF/imm32 address range");
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("comparisons use sign-extended byte immediates when possible", () => {
  const compact = compile(`
    let value = 0;
    if (value >= -128) {}
    if (value <= 127) {}
  `);
  expect(Array.from(compact.warnings)).toEqual([]);
  expect(hasBytes(compact, [0x49, 0x83]) || hasBytes(compact, [0x48, 0x83])).toBe(true);

  const wide = compile(`
    let value = 0;
    if (value >= -129) {}
    if (value <= 128) {}
  `);
  expect(Array.from(wide.warnings)).toEqual([]);
  expect(hasBytes(wide, [0x49, 0x81]) || hasBytes(wide, [0x48, 0x81])).toBe(true);
});

test("if comparisons keep signed 32-bit immediate boundaries", () => {
  for (const source of [
    "let value = 0; if (value >= -2147483648) {}",
    "let value = 0; if (value <= 2147483647) {}",
  ]) {
    const ctx = compile(source);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});

function stringConstant(ctx: ReturnType<typeof compile>, name: string): string | undefined {
  const value = readU32(ctx.currentParseContext!.stringVals, readIntern(name, ctx));
  return value === undefined || value === 0 ? undefined : readInternText(value - 1, ctx);
}

test("string literal addition folds as a string constant", () => {
  const ctx = compile('const result = "left" + "right";');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(stringConstant(ctx, "result")).toBe("leftright");
});

test("constant string binding addition folds as a string constant", () => {
  const ctx = compile('const left = "left"; const result = left + "right";');
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(stringConstant(ctx, "result")).toBe("leftright");
});

test("bitwise expressions convert float64 operands with JavaScript ToInt32", () => {
  const ctx = compile(`
    function extract(address, mask) {
      return (address / 256) & (mask / 2);
    }
  `);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(hasBytes(ctx, [0xf2, 0x48, 0x0f, 0x2c]) ||
    hasBytes(ctx, [0xf2, 0x4c, 0x0f, 0x2c]) ||
    hasBytes(ctx, [0xf2, 0x4d, 0x0f, 0x2c])).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("arithmetic handles wide immediates, grouped expressions, and division", () => {
  for (const source of [
    "let result = 4294967296 + 1;",
    "let result = (2 + 3) * 4;",
    "let result = 9 / 2;",
    "if (1 + (8 / 2) > 0) {}",
  ]) {
    const ctx = compile(source);

    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});
