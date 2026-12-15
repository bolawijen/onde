import { expect, test } from "bun:test";
import { compile } from "../harness";
import { objectPropertySlot, PROP_NUMBER, PROP_OBJECT } from "../../src/codegen/tables";

test("conditional object returns reuse the nested Bytes layout", () => {
  const ctx = compile("function createContext(flag) { return flag ? { bytes: new Bytes(8) } : { bytes: new Bytes(16) }; }");
  const layout = ctx.funcReturnLayouts[0];
  const slot = objectPropertySlot(layout, "bytes", ctx);
  const childLayout = ctx.objectPropObjectIds[slot];
  const childStart = ctx.objectPropStarts[childLayout];

  expect(ctx.warnings).toEqual([]);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_OBJECT);
  expect(childLayout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropStarts).toHaveLength(2);
  expect(ctx.objectPropCounts[childLayout]).toBe(2);
  expect(ctx.objectPropValueTypes[childStart]).toBe(PROP_OBJECT);
  expect(ctx.objectPropNames[childStart]).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[childStart + 1]).toBe(PROP_NUMBER);
});


test("source postfix increment and decrement update object properties", () => {
  const ctx = compile(`
    let state = { angle: 0 };
    state.angle++;
    state.angle--;
  `);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
