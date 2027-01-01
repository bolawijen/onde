import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { objectPropertySlot, PROP_NUMBER, PROP_OBJECT } from "../../node_modules/codegen/tables";

test("selfhost parser expands a direct object spread", () => {
  const ctx = compile("let state = { ...{ value: 7 } };");
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const valueSlot = objectPropertySlot(layout, "value", ctx);
  expect(ctx.objectPropValueTypes[valueSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[valueSlot]).toBe(7);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("object lowering expands nested literal spreads and keeps last-write wins", () => {
  const ctx = compile(
    "let state = { ...{ value: 7, nested: { inner: 9 } }, value: 11 };",
  );
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const valueSlot = objectPropertySlot(layout, "value", ctx);
  const nestedSlot = objectPropertySlot(layout, "nested", ctx);
  const nestedLayout = ctx.objectPropObjectIds[nestedSlot];
  const innerSlot = objectPropertySlot(nestedLayout, "inner", ctx);

  expect(ctx.objectPropValueTypes[valueSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[valueSlot]).toBe(11);
  expect(ctx.objectPropValueTypes[nestedSlot]).toBe(PROP_OBJECT);
  expect(ctx.objectPropValues[innerSlot]).toBe(9);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("object spread from a runtime identifier is rejected instead of ignored", () => {
  const ctx = compile("let source = { value: 7 }; let state = { ...source };");
  const stateId = readIntern("state", ctx);

  expect(ctx.currentParseContext!.objectLayouts[stateId]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toHaveLength(1);
  expect(Array.from(ctx.warnings)[0]).toMatch(/^object literal at byte [0-9]+ is not lowered$/);
});

test("nested runtime object spreads do not claim a child layout", () => {
  const ctx = compile("let source = { value: 7 }; let state = { nested: { ...source }, count: 3 };");
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const nestedSlot = objectPropertySlot(layout, "nested", ctx);
  const countSlot = objectPropertySlot(layout, "count", ctx);

  expect(ctx.objectPropValueTypes[nestedSlot]).toBe(0);
  expect(ctx.objectPropObjectIds[nestedSlot]).toBe(-1);
  expect(ctx.objectPropValueTypes[countSlot]).toBe(PROP_NUMBER);
  expect(Array.from(ctx.warnings)).toHaveLength(1);
});

test("a later object spread overwrites an earlier property assignment", () => {
  const ctx = compile("let state = { value: 7, ...{ value: 11 } };");
  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const valueSlot = objectPropertySlot(layout, "value", ctx);

  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(ctx.objectPropValueTypes[valueSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[valueSlot]).toBe(11);
  expect(Array.from(ctx.warnings)).toEqual([]);
});
