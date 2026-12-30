import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { objectLayoutForName, objectPropertySlot, PROP_NUMBER, PROP_OBJECT } from "../../node_modules/codegen/tables";

test("source object literals allocate runtime storage and bind their layout", () => {
  const ctx = compile("let point = { x: 7 }; if (point.x == 7) { let value = 3; }");
  const nameId = readIntern("point", ctx);
  const layout = objectLayoutForName("point", ctx);
  const slot = objectPropertySlot(layout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(nameId).toBeGreaterThanOrEqual(0);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(slot).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[slot]).toBe(7);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source object literals materialize nested object layouts", () => {
  const ctx = compile("let point = { position: { x: 7 } }; if (point.position.x == 7) { let value = 3; }");
  const layout = objectLayoutForName("point", ctx);
  const parentSlot = objectPropertySlot(layout, "position", ctx);
  const childLayout = ctx.objectPropObjectIds[parentSlot];
  const childSlot = objectPropertySlot(childLayout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.objectPropValueTypes[parentSlot]).toBe(PROP_OBJECT);
  expect(childLayout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[childSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[childSlot]).toBe(7);
});


test("source functions return object literals and propagate their layout to variables", () => {
  const ctx = compile("function createContext() { return { value: 42 }; } let context = createContext(); if (context.value == 42) { let result = 1; }");
  const layout = objectLayoutForName("context", ctx);
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[slot]).toBe(42);
});


test("source property access lowers directly from an object-returning call", () => {
  const ctx = compile("function createContext() { return { value: 42 }; } if (createContext().value == 42) { let result = 1; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnLayouts[0]).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("source functions preserve nested object layouts on returned literals", () => {
  const ctx = compile("function createContext() { return { position: { x: 7 } }; } if (createContext().position.x == 7) { let result = 1; }");
  const layout = ctx.funcReturnLayouts[0];
  const parentSlot = objectPropertySlot(layout, "position", ctx);
  const childLayout = ctx.objectPropObjectIds[parentSlot];
  const childSlot = objectPropertySlot(childLayout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.objectPropValueTypes[parentSlot]).toBe(PROP_OBJECT);
  expect(ctx.objectPropValueTypes[childSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[childSlot]).toBe(7);
});


test("source functions return object variables with their precomputed layout", () => {
  const ctx = compile("function createContext() { let value = { x: 7 }; return value; } let context = createContext(); if (context.x == 7) { let result = 1; }");
  const layout = objectLayoutForName("context", ctx);
  const slot = objectPropertySlot(layout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnLayouts[0]).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[slot]).toBe(7);
});

test("source identity return records the caller object layout", () => {
  const ctx = compile(
    "function identity(value) { return value; } let point = { x: 7 }; let copy = identity(point);",
  );
  const parameterSlot = ctx.funcParamStarts[0];
  const pointLayout = objectLayoutForName("point", ctx);

  expect(ctx.funcReturnParamIndices[0]).toBe(0);
  expect(ctx.funcParamLayoutStates[parameterSlot]).toBe(1);
  expect(ctx.funcParamLayoutIds[parameterSlot]).toBe(pointLayout);
  expect(objectLayoutForName("copy", ctx)).toBe(pointLayout);
});

test("source functions propagate object layouts from returned parameters", () => {
  const ctx = compile("function identity(value) { return value; } let point = { x: 7 }; let copy = identity(point); if (copy.x == 7) { let result = 1; }");
  const layout = objectLayoutForName("copy", ctx);
  const slot = objectPropertySlot(layout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnParamIndices[0]).toBe(0);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[slot]).toBe(7);
});

test("source direct property access propagates object layout through returned parameters", () => {
  const ctx = compile("function identity(value) { return value; } let point = { x: 7 }; if (identity(point).x == 7) { let result = 1; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnParamIndices[0]).toBe(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("source functions preserve parameter object layouts through local aliases", () => {
  const ctx = compile("function identity(value) { let result = value; return result; } let point = { x: 7 }; let copy = identity(point); if (copy.x == 7) { let result = 1; }");
  const layout = objectLayoutForName("copy", ctx);
  const slot = objectPropertySlot(layout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnParamIndices[0]).toBe(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[slot]).toBe(7);
});


test("source functions return conditional object literals with one shared layout", () => {
  const ctx = compile("function createContext(flag) { return flag ? { value: 42 } : { value: 7 }; } let context = createContext(true); if (context.value == 42) { let result = 1; }");
  const layout = objectLayoutForName("context", ctx);
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnLayouts[0]).toBeGreaterThanOrEqual(0);
  expect(layout).toBe(ctx.funcReturnLayouts[0]);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
});


test("source functions share nested layouts across conditional object returns", () => {
  const ctx = compile("function createContext(flag) { return flag ? { position: { x: 7 } } : { position: { x: 9 } }; } let context = createContext(true); if (context.position.x == 7) { let result = 1; }");
  const layout = objectLayoutForName("context", ctx);
  const parentSlot = objectPropertySlot(layout, "position", ctx);
  const childLayout = ctx.objectPropObjectIds[parentSlot];
  const childSlot = objectPropertySlot(childLayout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(layout).toBe(ctx.funcReturnLayouts[0]);
  expect(ctx.objectPropValueTypes[parentSlot]).toBe(PROP_OBJECT);
  expect(childLayout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[childSlot]).toBe(PROP_NUMBER);
});

test("source conditional object return rejects incompatible nested layouts", () => {
  const ctx = compile("function createContext(flag) { return flag ? { position: { x: 7 } } : { position: { y: 9 } }; }");

  expect(ctx.funcReturnLayouts[0]).toBe(-1);
});


test("source conditional object return shares layout with a local object branch", () => {
  const ctx = compile("function createContext(flag) { let fallback = { value: 9 }; return flag ? { value: 42 } : fallback; } let context = createContext(true); if (context.value == 42) { let result = 1; }");
  const layout = objectLayoutForName("context", ctx);
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnLayouts[0]).toBe(layout);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
});

test("source direct property access lowers through a conditional parameter return", () => {
  const ctx = compile("function choose(flag, value) { return flag ? value : value; } let point = { x: 7 }; if (choose(false, point).x == 7) { let done = 1; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnParamIndices[0]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("source conditional returns preserve a parameter object layout through aliases", () => {
  const ctx = compile("function choose(flag, value) { let alias = value; return flag ? value : alias; } let point = { x: 7 }; let result = choose(true, point); if (result.x == 7) { let done = 1; }");
  const layout = objectLayoutForName("result", ctx);
  const slot = objectPropertySlot(layout, "x", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnParamIndices[0]).toBe(1);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[slot]).toBe(7);
});

test("source conditional object return preserves layout when both branches are local aliases", () => {
  const ctx = compile("function createContext(flag) { let first = { value: 1 }; let second = first; return flag ? first : second; } let context = createContext(true); if (context.value == 1) { let result = 1; }");
  const layout = objectLayoutForName("context", ctx);
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.funcReturnLayouts[0]).toBe(layout);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
});

test("Arena object assignment emits a store before reading the second slot", () => {
  const ctx = compile("const point = { x: 3, answer: 0 }; point.answer = 42; const result = point.answer;");
  const code = Buffer.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length));
  const allocation = code.indexOf(Buffer.from([0xb8, 9, 0, 0, 0, 0x31, 0xff, 0xbe, 16, 0, 0, 0]));
  const write = code.indexOf(Buffer.from([0x49, 0x89, 0x44, 0x24, 8]));
  const read = code.indexOf(Buffer.from([0x49, 0x8b, 0x44, 0x24, 8]));
  expect(allocation).toBeGreaterThanOrEqual(0);
  expect(write).toBeGreaterThan(allocation);
  expect(read).toBeGreaterThan(write);
});


test("source object returns accept contextual keyword shorthand properties", () => {
  const ctx = compile(
    "function createRecord(type) { const value = 2; const objectId = 3; const binding = 4; return { type, value, objectId, binding }; }",
  );
  const layout = ctx.funcReturnLayouts[0];
  const slot = objectPropertySlot(layout, "type", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(slot).toBeGreaterThanOrEqual(0);
});


test("source property access accepts contextual keyword member names", () => {
  const ctx = compile("let record = { type: 7 }; record.type;");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
