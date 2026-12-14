import { expect, test } from "bun:test";
import { compile } from "../harness";
import { objectPropertySlot, PROP_NUMBER, PROP_OBJECT } from "../../src/codegen/tables";
import { createContext } from "../../src/codegen/context";
import { ensureByteInstanceLayout } from "../../src/codegen/bytes";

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

test("byte instance layout is shared and rejects incompatible shapes", () => {
  const ctx = createContext();
  const layout = ensureByteInstanceLayout(ctx);
  expect(layout).toBe(0);
  expect(ctx.objectPropStarts).toHaveLength(1);
  expect(ensureByteInstanceLayout(ctx, layout)).toBe(layout);
  expect(ctx.objectPropStarts).toHaveLength(1);

  const start = ctx.objectPropStarts[layout];
  ctx.objectPropValueTypes[start + 1] = PROP_OBJECT;
  expect(ensureByteInstanceLayout(ctx, layout)).toBeUndefined();
});
