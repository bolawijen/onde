import { expect, test } from "bun:test";
import {
  BIN_ADD, BIN_AND, BIN_DIV, BIN_MOD, BIN_MUL, BIN_OR, BIN_SUB, BIN_SHL, BIN_SHR, BIN_USHR, BIN_POW,
  binOpOf, compoundOpOf,
} from "../../node_modules/codegen/ops";
import createContext from "../../node_modules/codegen/context";
import { expr } from "../../node_modules/codegen/eval";
import { generate } from "../../node_modules/codegen";
import { isBooleanConditionSupported } from "../../node_modules/codegen/eval-predicates";
import {
  knownTableObjectHasProperty, resolveCondition, staticPropertyKey,
} from "../../node_modules/codegen/conditions";
import { applyExpressionBinaryOperation } from "../../node_modules/codegen/eval-expression-arithmetic";
import * as ts from "typescript";
import { movImm } from "../../node_modules/codegen/control-flow";
import { bitwise32Reg, bitwise32Imm, bitwiseReg, bitwiseImm } from "../../node_modules/codegen/bitwise";
import { canLowerTableElementIndex } from "../../node_modules/codegen/eval-element-access";
import { registerBuffer } from "../../node_modules/codegen/tables";
import { writeIntern, writeNameLocation } from "../../node_modules/codegen/name";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

test("operator mapping preserves arithmetic token identities", () => {
  expect(binOpOf(SyntaxKind.PlusToken)).toBe(BIN_ADD);
  expect(binOpOf(SyntaxKind.MinusToken)).toBe(BIN_SUB);
  expect(binOpOf(SyntaxKind.AsteriskToken)).toBe(BIN_MUL);
  expect(binOpOf(SyntaxKind.SlashToken)).toBe(BIN_DIV);
  expect(binOpOf(SyntaxKind.PercentToken)).toBe(BIN_MOD);
  expect(binOpOf(SyntaxKind.AsteriskAsteriskToken)).toBe(BIN_POW);
});

test("operator mapping rejects unsupported syntax tokens", () => {
  expect(binOpOf(SyntaxKind.EqualsToken)).toBeUndefined();
  expect(binOpOf(SyntaxKind.InKeyword)).toBeUndefined();
  expect(binOpOf(SyntaxKind.QuestionQuestionToken)).toBeUndefined();
});

test("JavaScript shift operators map to distinct backend operations", () => {
  expect(binOpOf(SyntaxKind.LessThanLessThanToken)).toBe(BIN_SHL);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanToken)).toBe(BIN_SHR);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanGreaterThanToken)).toBe(BIN_USHR);
  expect(binOpOf(SyntaxKind.LessThanLessThanToken)).toBe(BIN_SHL);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanToken)).toBe(BIN_SHR);
  expect(binOpOf(SyntaxKind.GreaterThanGreaterThanGreaterThanToken)).toBe(BIN_USHR);
  expect(compoundOpOf(SyntaxKind.LessThanLessThanEqualsToken)).toBe(BIN_SHL);
  expect(compoundOpOf(SyntaxKind.GreaterThanGreaterThanEqualsToken)).toBe(BIN_SHR);
  expect(compoundOpOf(SyntaxKind.GreaterThanGreaterThanGreaterThanEqualsToken)).toBe(BIN_USHR);
  expect(compoundOpOf(SyntaxKind.AmpersandEqualsToken)).toBe(BIN_AND);
  expect(compoundOpOf(SyntaxKind.BarEqualsToken)).toBe(BIN_OR);
});



test("nested source element access can be used as an array index", () => {
  const ast = parse("const offset = offsets[patchIndex];");
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  const ctx = createContext();
  registerBuffer("offsets", 8, false, 4, ctx);
  writeNameLocation(writeIntern("patchIndex", ctx), ctx);

  expect(index).toBeGreaterThanOrEqual(0);
  expect(canLowerTableElementIndex(ast, index, ctx)).toBe(true);
});

test("source unary logical-not expressions lower to boolean values", () => {
  const ast = parse("!false;");
  const index = ast.kinds.findIndex((kind) => kind === SyntaxKind.PrefixUnaryExpression);
  const ctx = createContext();

  expect(index).toBeGreaterThanOrEqual(0);
  expect(expr(0, ast, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

function containsInstruction(bytes: Uint8Array, sequence: number[]): boolean {
  for (let start = 0; start <= bytes.length - sequence.length; start++) {
    let matches = true;
    for (let offset = 0; offset < sequence.length; offset++)
      if (bytes[start + offset] !== sequence[offset]) { matches = false; break; }
    if (matches) return true;
  }
  return false;
}

test("native codegen lowers signed, unsigned, and left shifts", () => {
  const ast = parse(
    "let value = -8; " +
    "const arithmetic = value >> 1; " +
    "const unsigned = value >>> 1; " +
    "const left = value << 2;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  const bytes = ctx.instructs.buffer.slice(0, ctx.instructs.length);
  expect(ctx.warnings.size).toBe(0);
  expect(containsInstruction(bytes, [0xc1])).toBe(true);
  expect(bytes.some((byte, index) => (byte & 0xf8) === 0x48 && bytes[index + 1] === 0x63)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native codegen lowers variable shift counts through CL", () => {
  const ast = parse(
    "let value = -8; " +
    "let count = 2; " +
    "const arithmetic = value >> count; " +
    "const unsigned = value >>> count; " +
    "const left = value << count;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  const bytes = ctx.instructs.buffer.slice(0, ctx.instructs.length);
  expect(ctx.warnings.size).toBe(0);
  expect(containsInstruction(bytes, [0xd3])).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native codegen lowers shift compound assignments", () => {
  const ast = parse(
    "let value = -8; " +
    "value <<= 2; " +
    "value >>= 1; " +
    "value >>>= 1;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native codegen coerces fractional constant shift counts", () => {
  const ast = parse("let value = 8; const shifted = value << 1.5;");
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(containsInstruction(ctx.instructs.buffer.slice(0, ctx.instructs.length), [0xc1])).toBe(true);
});

test("native codegen applies signed 32-bit semantics to bitwise operators", () => {
  const ast = parse(
    "let value = -1; " +
    "let mask = 4294967295; " +
    "const anded = value & 255; " +
    "const andMask = value & mask; " +
    "const ored = value | 0; " +
    "const xored = value ^ mask;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  const bytes = ctx.instructs.buffer.slice(0, ctx.instructs.length);
  expect(ctx.warnings.size).toBe(0);
  expect(containsInstruction(bytes, [0x21])).toBe(true);
  expect(containsInstruction(bytes, [0x31])).toBe(true);
  expect(bytes.some((byte, index) => (byte & 0xf8) === 0x48 && bytes[index + 1] === 0x63)).toBe(true);
});

test("TypeScript frontend lowers bitwise operators with Int32 instructions", () => {
  const source = ts.createSourceFile(
    "shift.ts",
    "left & right;",
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const statement = source.statements[0] as ts.ExpressionStatement;
  const expression = statement.expression as ts.BinaryExpression;
  const ctx = createContext();

  const supported = applyExpressionBinaryOperation(0, BIN_AND, expression.right, ctx, {
    evaluate(dest, _expression, context) {
      movImm(dest, -1, context);
      return true;
    },
    resolveOperand() {
      return { imm: 0xffffffff };
    },
    containsDivMod() {
      return false;
    },
  });

  const bytes = ctx.instructs.buffer.slice(0, ctx.instructs.length);
  expect(supported).toBe(true);
  expect(containsInstruction(bytes, [0x81])).toBe(true);
  expect(bytes.some((byte, index) => (byte & 0xf8) === 0x48 && bytes[index + 1] === 0x63)).toBe(true);
});

test("native codegen converts literal string and nullish shift counts", () => {
  const ast = parse(
    "let value = 8; " +
    "const numericString = value << \"2\"; " +
    "const nullish = value >>> undefined; " +
    "const booleanCount = value >> true;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("TypeScript frontend lowers variable shift counts through CL", () => {
  const source = ts.createSourceFile(
    "shift.ts",
    "left >>> amount;",
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const statement = source.statements[0] as ts.ExpressionStatement;
  const expression = statement.expression as ts.BinaryExpression;
  const ctx = createContext();

  const supported = applyExpressionBinaryOperation(0, BIN_USHR, expression.right, ctx, {
    evaluate(dest, _expression, context) {
      movImm(dest, 3, context);
      return true;
    },
    resolveOperand() {
      return { reg: 10 };
    },
    containsDivMod() {
      return false;
    },
  });

  expect(supported).toBe(true);
  expect(containsInstruction(ctx.instructs.buffer.slice(0, ctx.instructs.length), [0xd3])).toBe(true);
});

test("native codegen lowers bitwise compound assignments as Int32", () => {
  const ast = parse(
    "let value = -1; " +
    "value &= 255; " +
    "value |= 256;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native codegen lowers in across literal objects and safe literal spreads", () => {
  const ast = parse(
    'const target = { foo: 1 }; '+
    'const direct = "foo" in { foo: 1 }; ' +
    'const missing = "bar" in { foo: 1 }; ' +
    'const constantExpression = ("fo" + "o") in { foo: 1 }; ' +
    'const fromVariable = "foo" in target; ' +
    'const numericKey = 2 in { 2: 1 }; ' +
    'const spreadKey = "foo" in { ...{ foo: 1 } };',
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("packed in support and condition resolution agree for a literal object", () => {
  const table = parse('"foo" in { foo: 1 };');
  const index = table.kinds.findIndex((kind) => kind === SyntaxKind.BinaryExpression);
  const ctx = createContext();

  expect(index).toBeGreaterThanOrEqual(0);
  expect(isBooleanConditionSupported(table, index, ctx)).toBe(true);
  const keyNode = table.firstChildren[index];
  const objectNode = table.nextSiblings[keyNode];
  expect(staticPropertyKey(table, keyNode, ctx)).toBe("foo");
  expect(knownTableObjectHasProperty(table, objectNode, "foo", ctx)).toBe(true);
  expect(resolveCondition(table, ctx, index)).toBeDefined();
});

test("packed in resolves a direct own property on an object literal", () => {
  const ctx = createContext();
  generate(parse('const found = "foo" in { foo: 1 };'), ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed in resolves an absent own property on an object literal", () => {
  const ctx = createContext();
  generate(parse('const found = "bar" in { foo: 1 };'), ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed in resolves a concatenated static string key", () => {
  const ctx = createContext();
  generate(parse('const found = ("fo" + "o") in { foo: 1 };'), ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed in coerces numeric property keys before lookup", () => {
  const ctx = createContext();
  generate(parse('const found = 2 in { 2: 1 };'), ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed in resolves own properties through literal object spreads", () => {
  const ctx = createContext();
  generate(parse('const found = "foo" in { ...{ foo: 1 } };'), ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed in resolves own properties from known object bindings", () => {
  const ctx = createContext();
  generate(parse('const target = { foo: 1 }; const found = "foo" in target;'), ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed in observes property deletion before checking own-property presence", () => {
  const ctx = createContext();
  generate(parse('let target = { foo: 1 }; delete target.foo; const found = "foo" in target;'), ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("native codegen does not erase effects from in object values", () => {
  const ast = parse('const found = "foo" in { foo: sideEffect() };');
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBeGreaterThan(0);
});

test("native in checks reflect deletes from known object layouts", () => {
  const ast = parse(
    "let target = { foo: 1 }; " +
    "delete target.foo; " +
    'const found = "foo" in target; ' +
    "target.foo = 2; " +
    'const restored = "foo" in target;',
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native codegen rejects mutable string variables as static in keys", () => {
  const ast = parse(
    'let key = "foo"; ' +
    'key = "bar"; ' +
    'const found = key in { foo: 1 };',
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBeGreaterThan(0);
});

test("native in does not trust object layouts after possible mutating calls", () => {
  const ast = parse(
    "let target = { foo: 1 }; " +
    "function remove(value) { delete value.foo; } " +
    "remove(target); " +
    'const found = "foo" in target;',
  );
  const ctx = createContext();

  generate(ast, ctx);
  expect(ctx.warnings.size).toBeGreaterThan(0);
});


test("bitwise emitters encode charcode operators with correct x86 opcodes", () => {
  const cases = [
    [SyntaxKind.AmpersandToken, 0x21, 4],
    [SyntaxKind.BarToken, 0x09, 1],
    [SyntaxKind.CaretToken, 0x31, 6],
  ] as const;

  for (const [op, opcode, extension] of cases) {
    const regContext = createContext();
    bitwise32Reg(op, 9, 10, regContext);
    expect(Array.from(regContext.instructs.buffer.slice(0, regContext.instructs.length)))
      .toEqual([0x45, opcode, 0xd1]);

    const immContext = createContext();
    bitwise32Imm(op, 9, 0x12345678, immContext);
    expect(Array.from(immContext.instructs.buffer.slice(0, immContext.instructs.length)))
      .toEqual([0x41, 0x81, 0xc0 | (extension << 3) | 1, 0x78, 0x56, 0x34, 0x12]);
  }
});

test("64-bit bitwise emitters preserve REX register extensions", () => {
  const regContext = createContext();
  bitwiseReg(SyntaxKind.CaretToken, 9, 10, regContext);
  expect(Array.from(regContext.instructs.buffer.slice(0, regContext.instructs.length)))
    .toEqual([0x4d, 0x31, 0xd1]);

  const immContext = createContext();
  bitwiseImm(SyntaxKind.AmpersandToken, 9, -1, immContext);
  expect(Array.from(immContext.instructs.buffer.slice(0, immContext.instructs.length)))
    .toEqual([0x49, 0x83, 0xe1, 0xff]);
});


const X86_GROUP_3_OPCODE = 0xf7;
const X86_MODRM_REG_FIELD_MASK = 0x38;
const X86_NOT_EXTENSION_BITS = 0x10;

test("native codegen lowers bitwise NOT for numeric identifiers and object properties", () => {
  const ast = parse(
    "let value = 7; " +
    "let state = { value: 11 }; " +
    "const invertedIdentifier = ~value; " +
    "const invertedProperty = ~state.value;",
  );
  const ctx = createContext();

  generate(ast, ctx);
  const bytes = ctx.instructs.buffer.slice(0, ctx.instructs.length);

  expect(ctx.warnings.size).toBe(0);
  const bitwiseNotCount = bytes.reduce((count, opcode, index) =>
    count + Number(opcode === X86_GROUP_3_OPCODE && index + 1 < bytes.length &&
      (bytes[index + 1] & X86_MODRM_REG_FIELD_MASK) === X86_NOT_EXTENSION_BITS), 0);
  expect(bitwiseNotCount).toBe(2);
});
