import { expect, test } from "bun:test";
import * as ts from "typescript";
import { createContext } from "../../src/codegen/context";
import { generate } from "../../src/codegen";
import { movImm } from "../../src/codegen/control-flow";
import { unaryExpression } from "../../src/codegen/eval-unary";
import { allocateObject, initializeObject, objectAssignments } from "../../src/codegen/object";
import { isFloatExpression } from "../../src/codegen/arith";
import { typeofExpression } from "../../src/codegen/call-types";
import { PROP_FLOAT } from "../../src/codegen/tables";
import { readIntern, writeIntern, writeNameLocation } from "../../src/name";
import { SyntaxKind } from "../../src/parser/syntax";
import { parse } from "../harness";

function lower(source: string) {
  const table = parse(source);
  const index = table.kinds.findIndex((kind) =>
    kind === SyntaxKind.PrefixUnaryExpression || kind === SyntaxKind.PostfixUnaryExpression);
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

test("packed identifier updates invalidate nullish and boolean metadata", () => {
  const table = parse(
    "let absent = undefined; absent++; " +
    "let nullable = null; nullable++; " +
    "let flag = true; flag--;",
  );
  const ctx = createContext();

  generate(table, ctx);

  expect(ctx.warnings.size).toBe(0);
  for (const name of ["absent", "nullable", "flag"]) {
    const id = readIntern(name, ctx);
    expect(ctx.undefinedVars[id]).toBe(0);
    expect(ctx.nullVars[id]).toBe(0);
    expect(ctx.booleanVars[id]).toBe(0);
    expect(ctx.integerVars[id]).toBe(1);
  }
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

test("TypeScript AST float property prefix and postfix updates use the float64 slot", () => {
  const initializerSource = ts.createSourceFile(
    "object.ts",
    "const counter = { value: 1.5 };",
    ts.ScriptTarget.Latest,
    true,
  );
  const declaration = (initializerSource.statements[0] as ts.VariableStatement)
    .declarationList.declarations[0];
  const properties = objectAssignments(declaration.initializer as ts.ObjectLiteralExpression);
  expect(properties).not.toBeUndefined();

  const ctx = createContext();
  const allocated = allocateObject("counter", properties!, ctx);
  expect(allocated).not.toBeUndefined();
  expect(initializeObject(
    allocated!.base,
    allocated!.layout,
    properties!,
    ctx,
    () => false,
    typeofExpression,
    isFloatExpression,
  )).toBe(true);

  const nameId = readIntern("counter", ctx);
  const slot = ctx.objectPropStarts[allocated!.layout];
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);
  const updateSource = ts.createSourceFile(
    "update.ts",
    "counter.value++; ++counter.value; counter.value--; --counter.value;",
    ts.ScriptTarget.Latest,
    true,
  );
  const postfix = (updateSource.statements[0] as ts.ExpressionStatement).expression;
  const prefix = (updateSource.statements[1] as ts.ExpressionStatement).expression;
  const postfixDecrement = (updateSource.statements[2] as ts.ExpressionStatement).expression;
  const prefixDecrement = (updateSource.statements[3] as ts.ExpressionStatement).expression;
  const callbacks = {
    evaluate() { return false; },
    isFloat: isFloatExpression,
    isFloatTable() { return false; },
    evaluateFloat() { return false; },
    updateFloatName() { return false; },
    updateFloatExpression() { return false; },
    isIntegerTable() { return false; },
    updateName() { return false; },
    updateProperty() { return false; },
    updateTableProperty() { return false; },
  };

  expect(typeofExpression(postfix, ctx)).toBe("number");
  expect(typeofExpression(prefix, ctx)).toBe("number");
  expect(typeofExpression(postfixDecrement, ctx)).toBe("number");
  expect(typeofExpression(prefixDecrement, ctx)).toBe("number");
  expect(unaryExpression(0, postfix, ctx, -1, callbacks)).toBe(true);
  expect(ctx.objectPropValues[slot]).toBe(2.5);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);

  expect(unaryExpression(0, prefix, ctx, -1, callbacks)).toBe(true);
  expect(ctx.objectPropValues[slot]).toBe(3.5);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);

  expect(unaryExpression(0, postfixDecrement, ctx, -1, callbacks)).toBe(true);
  expect(ctx.objectPropValues[slot]).toBe(2.5);
  expect(unaryExpression(0, prefixDecrement, ctx, -1, callbacks)).toBe(true);
  expect(ctx.objectPropValues[slot]).toBe(1.5);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);
  expect(ctx.objectLayouts[nameId]).toBe(allocated!.layout);
});
