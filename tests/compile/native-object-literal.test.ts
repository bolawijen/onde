import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../src/name";
import { objectLayoutForName, objectPropertySlot, PROP_NUMBER } from "../../src/codegen/tables";

test("native object literals allocate runtime storage and bind their layout", () => {
  const ctx = compile("let point = { x: 7 }; if (point.x == 7) { let value = 3; }");
  const nameId = readIntern("point", ctx);
  const layout = objectLayoutForName("point", ctx);
  const slot = objectPropertySlot(layout, "x", ctx);

  expect(ctx.warnings).toEqual([]);
  expect(nameId).toBeGreaterThanOrEqual(0);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(slot).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[slot]).toBe(7);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native object literals materialize nested object layouts", () => {
  const ctx = compile("let point = { position: { x: 7 } }; if (point.position.x == 7) { let value = 3; }");
  const layout = objectLayoutForName("point", ctx);
  const parentSlot = objectPropertySlot(layout, "position", ctx);
  const childLayout = ctx.objectPropObjectIds[parentSlot];
  const childSlot = objectPropertySlot(childLayout, "x", ctx);

  expect(ctx.warnings).toEqual([]);
  expect(ctx.objectPropValueTypes[parentSlot]).toBe(3);
  expect(childLayout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[childSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[childSlot]).toBe(7);
});
