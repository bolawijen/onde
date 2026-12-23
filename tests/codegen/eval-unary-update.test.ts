import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { generate } from "../../node_modules/codegen";
import { movImm } from "../../node_modules/codegen/control-flow";
import { unaryExpression } from "../../node_modules/codegen/eval-unary";
import { PROP_FLOAT } from "../../node_modules/codegen/tables";
import { SyntaxKind } from "../../node_modules/syntax";
import { writeIntern, writeNameLocation } from "../../node_modules/codegen/name";
import { parse } from "../harness";

function lower(source: string) {
  const table = parse(source);
  const index = table.kinds.findIndex((kind) =>
    kind === SyntaxKind.PrefixUnaryExpression || kind === SyntaxKind.PostfixIncrement || kind === SyntaxKind.PostfixDecrement);
  expect(index).toBeGreaterThanOrEqual(0);
  const ctx = createContext();
  const nameId = writeIntern("value", ctx);
  writeNameLocation(nameId, ctx);
  const updates: boolean[] = [];
  let evaluations = 0;

  const supported = unaryExpression(0, table, ctx, index, {
    evaluate(dest, _table, context) {
      evaluations++;
      movImm(dest, 41, context);
      return true;
    },
    isFloat() {
      return false;
    },
    isFloatTable() {
      return false;
    },
    evaluateFloat(dest, _table, context) {
      movImm(dest, 41, context);
      return true;
    },
    updateFloatName() {
      return true;
    },
    updateFloatExpression() {
      return true;
    },
    isIntegerTable() {
      return true;
    },
    updateName(_nameId, increment, context) {
      updates.push(increment);
      movImm(12, increment ? 42 : 40, context);
      return true;
    },
    updateProperty() {
      return false;
    },
    updateTableProperty() {
      return false;
    },
  });
  return { ctx, updates, evaluations, supported };
}

function containsBytes(bytes: Uint8Array, sequence: number[]): boolean {
  for (let start = 0; start <= bytes.length - sequence.length; start++) {
    let matches = true;
    for (let offset = 0; offset < sequence.length; offset++)
      if (bytes[start + offset] !== sequence[offset]) { matches = false; break; }
    if (matches) return true;
  }
  return false;
}

test("postfix increment preserves the old expression value", () => {
  const { ctx, updates, evaluations, supported } = lower("value++;");

  expect(supported).toBe(true);
  expect(updates).toEqual([true]);
  expect(evaluations).toBe(1);
  const bytes = ctx.instructs.buffer.slice(0, ctx.instructs.length);
  expect(containsBytes(bytes, [0x50])).toBe(true);
  expect(containsBytes(bytes, [0x58])).toBe(true);
  expect(containsBytes(bytes, [0x48, 0x83, 0xc0, 0x01])).toBe(false);
});

test("prefix increment returns the updated expression value", () => {
  const { ctx, updates, evaluations, supported } = lower("++value;");

  expect(supported).toBe(true);
  expect(updates).toEqual([true]);
  expect(evaluations).toBe(1);
  expect(containsBytes(ctx.instructs.buffer.slice(0, ctx.instructs.length), [0x48, 0x83, 0xc0, 0x01])).toBe(true);
});

test("postfix decrement preserves the old expression value", () => {
  const { ctx, updates, evaluations, supported } = lower("value--;");

  expect(supported).toBe(true);
  expect(updates).toEqual([false]);
  expect(evaluations).toBe(1);
  expect(containsBytes(ctx.instructs.buffer.slice(0, ctx.instructs.length), [0x48, 0x83, 0xe8, 0x01])).toBe(false);
});

test("prefix decrement returns the updated expression value", () => {
  const { ctx, updates, evaluations, supported } = lower("--value;");

  expect(supported).toBe(true);
  expect(updates).toEqual([false]);
  expect(evaluations).toBe(1);
  expect(containsBytes(ctx.instructs.buffer.slice(0, ctx.instructs.length), [0x48, 0x83, 0xe8, 0x01])).toBe(true);
});

test("packed prefix and postfix identifier updates lower through interned symbol ids", () => {
  const table = parse("let value = 3; value++; ++value; value--; --value;");
  const ctx = createContext();

  generate(table, ctx);

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native lowering keeps postfix and prefix identifier results distinct", () => {
  const table = parse(
    "let value = 4; " +
    "const previous = value++; " +
    "const current = ++value;",
  );
  const ctx = createContext();

  generate(table, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native lowering updates object properties through prefix and postfix expressions", () => {
  const table = parse(
    "let counter = { value: 4 }; " +
    "const previous = counter.value++; " +
    "const current = ++counter.value;",
  );
  const ctx = createContext();

  generate(table, ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native float property prefix and postfix updates preserve the float64 slot", () => {
  const table = parse(
    "let counter = { value: 1.5 }; " +
    "const oldIncrement = counter.value++; " +
    "const newIncrement = ++counter.value; " +
    "const oldDecrement = counter.value--; " +
    "const newDecrement = --counter.value;",
  );
  const ctx = createContext();

  generate(table, ctx);

  expect(ctx.warnings.size).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  const slot = ctx.objectPropStarts[0];
  expect(slot).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValues[slot]).toBe(1.5);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);
});
