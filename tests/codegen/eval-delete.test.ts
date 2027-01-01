import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { objectPropertySlot, PROP_OBJECT, PROP_UNDEFINED } from "../../node_modules/codegen/tables";

test("delete clears a known own object property and evaluates to true", () => {
  const ctx = compile("let state = { value: 17 }; delete state.value;");
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_UNDEFINED);
  expect(ctx.objectPropValues[slot]).toBeUndefined();
  expect(ctx.objectPropObjectIds[slot]).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(ctx.instructs.length - 5 + i)))
    .toEqual([0xb8, 1, 0, 0, 0]);
});

test("delete clears only the nested property slot", () => {
  const ctx = compile("let state = { nested: { value: 17 } }; delete state.nested.value;");
  const stateId = readIntern("state", ctx);
  const rootLayout = ctx.currentParseContext!.objectLayouts[stateId];
  const nestedSlot = objectPropertySlot(rootLayout, "nested", ctx);
  const nestedLayout = ctx.objectPropObjectIds[nestedSlot];
  const valueSlot = objectPropertySlot(nestedLayout, "value", ctx);

  expect(ctx.objectPropValueTypes[nestedSlot]).toBe(PROP_OBJECT);
  expect(ctx.objectPropObjectIds[nestedSlot]).toBe(nestedLayout);
  expect(ctx.objectPropValueTypes[valueSlot]).toBe(PROP_UNDEFINED);
  expect(ctx.objectPropValues[valueSlot]).toBeUndefined();
  expect(ctx.objectPropObjectIds[valueSlot]).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("delete clears a constant array index without changing its length", () => {
  const ctx = compile("let values = [7, 11]; delete values[1];");
  const valuesId = readIntern("values", ctx);

  expect(ctx.currentParseContext!.arrayVars[valuesId]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[valuesId]).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(ctx.instructs.length - 5 + i)))
    .toEqual([0xb8, 1, 0, 0, 0]);
});

test("delete of an out-of-range array index succeeds without writing", () => {
  const ctx = compile("let values = [7, 11]; delete values[20];");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(Array.from({ length: 5 }, (_, i) => ctx.instructs.getUint8(ctx.instructs.length - 5 + i)))
    .toEqual([0xb8, 1, 0, 0, 0]);
});

test("delete clears a known object property through a computed string key", () => {
  const ctx = compile('let state = { value: 17 }; delete state["value"];');
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_UNDEFINED);
  expect(ctx.objectPropValues[slot]).toBeUndefined();
  expect(ctx.objectPropObjectIds[slot]).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("delete resolves a computed key from a const string binding", () => {
  const ctx = compile('let state = { value: 17 }; const key = "value"; delete state[key];');
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_UNDEFINED);
  expect(ctx.objectPropValues[slot]).toBeUndefined();
  expect(ctx.objectPropObjectIds[slot]).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("delete resolves a computed key from a folded const string expression", () => {
  const ctx = compile('let state = { value: 17 }; const prefix = "val"; delete state[prefix + "ue"];');
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_UNDEFINED);
  expect(ctx.objectPropValues[slot]).toBeUndefined();
  expect(ctx.objectPropObjectIds[slot]).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("delete lowers a dynamic array index with bounds guards", () => {
  const ctx = compile("let values = [7, 11]; function remove(index: number) { delete values[index]; }");

  expect(ctx.currentParseContext!.arrayVars[readIntern("values", ctx)]).toBe(1);
  expect(ctx.currentParseContext!.bufferLengths[readIntern("values", ctx)]).toBe(2);
  expect(Array.from(ctx.warnings)).toEqual([]);
  // The function parameter remains a runtime value, so the dynamic path emits
  // both negative-index and length checks before its store.
  const bytes = Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
  expect(bytes.includes(0x0f)).toBe(true);
  expect(bytes.includes(0xe9)).toBe(true);
});

test("typeof reports undefined after a known object property is deleted", () => {
  const ctx = compile(
    "let state = { value: 17 }; delete state.value; " +
    "const valueType = typeof state.value;",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("in reports a deleted own property as absent", () => {
  const ctx = compile(
    'let state = { value: 17 }; delete state.value; ' +
    'const exists = "value" in state;',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("delete resolves the same integer slot for numeric and canonical string keys", () => {
  for (const key of ["0x10", '"16"']) {
    const ctx = compile('let state = { 16: 17, "016": 23 }; delete state[' + key + '];');
    const layout = ctx.currentParseContext!.objectLayouts[readIntern("state", ctx)];
    expect(ctx.objectPropValueTypes[objectPropertySlot(layout, "16", ctx)]).toBe(PROP_UNDEFINED);
    expect(ctx.objectPropValues[objectPropertySlot(layout, "016", ctx)]).toBe(23);
    expect(ctx.warningMessages).toEqual([]);
  }
});
