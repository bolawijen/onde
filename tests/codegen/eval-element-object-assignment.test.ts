import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../src/name";
import { objectPropertySlot, PROP_NUMBER } from "../../src/codegen/tables";

test("computed object assignments update known own-property slots", () => {
  const ctx = compile(
    'let state = { value: 1, 16: 4, nested: { inner: 2 } }; ' +
    'state["value"] = 7; const key = "value"; state[key] = 9; ' +
    'state[0x10] = 12; state.nested["inner"] = 11; ' +
    'const valueType = typeof state["value"];',
  );
  const stateLayout = ctx.objectLayouts[readIntern("state", ctx)];
  const valueSlot = objectPropertySlot(stateLayout, "value", ctx);
  const numericSlot = objectPropertySlot(stateLayout, "16", ctx);
  const nestedSlot = objectPropertySlot(stateLayout, "nested", ctx);
  const nestedLayout = ctx.objectPropObjectIds[nestedSlot];
  const innerSlot = objectPropertySlot(nestedLayout, "inner", ctx);

  expect(ctx.objectPropValues[valueSlot]).toBe(9);
  expect(ctx.objectPropValueTypes[valueSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[numericSlot]).toBe(12);
  expect(ctx.objectPropValueTypes[numericSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[innerSlot]).toBe(11);
  expect(ctx.objectPropValueTypes[innerSlot]).toBe(PROP_NUMBER);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("computed object compound assignments update the existing value slot", () => {
  const ctx = compile(
    'let state = { count: 5 }; state["count"] += 3;',
  );
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "count", ctx);

  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("computed object assignments reject runtime keys and unknown properties", () => {
  const dynamic = compile(
    'let state = { value: 1 }; function write(key: string) { state[key] = 2; }',
  );
  const missing = compile(
    'let state = { value: 1 }; state["other"] = 2;',
  );

  expect(Array.from(dynamic.warnings).length).toBeGreaterThan(0);
  expect(Array.from(missing.warnings).length).toBeGreaterThan(0);
});

test("computed object writes do not reuse a mutated let string key", () => {
  const ctx = compile(
    'let key = "value"; let state = { value: 1, other: 2 }; ' +
    'key = "other"; state[key] = 3;',
  );

  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
});
