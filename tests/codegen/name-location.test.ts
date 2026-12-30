import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import {
  NAME_LOCATION_GLOBAL, NAME_LOCATION_LOCAL, readNameLocation, writeNameLocation,
  pushLocalNameScope, popLocalNameScope, writeIntern,
} from "../../node_modules/codegen/name";

test("name locations use stable rows in parallel storage columns", () => {
  const ctx = createContext();
  const nameId = writeIntern("value", ctx);
  const location = writeNameLocation(nameId, ctx);
  expect(typeof location).toBe("number");
  expect(location).toBe(0);
  expect(ctx.nameLocationKinds[location!]).toBe(NAME_LOCATION_GLOBAL);
  expect(ctx.nameLocationSlots[location!]).toBe(-1);
  expect(ctx.nameLocationOffsets[location!]).toBeGreaterThanOrEqual(0);
  expect(ctx.globalNameLocations[nameId]).toBe(location);
  expect(readNameLocation(nameId, ctx)).toBe(location);
  expect(ctx.nameLocationKinds).toHaveLength(ctx.nameLocationSlots.length);
  expect(ctx.nameLocationKinds).toHaveLength(ctx.nameLocationRegisters.length);
  expect(ctx.nameLocationKinds).toHaveLength(ctx.nameLocationOffsets.length);
});

test("shadowed local names keep distinct stable location rows", () => {
  const ctx = createContext();
  ctx.localNames = [];
  ctx.localNameLocations = [];
  const nameId = writeIntern("value", ctx);
  pushLocalNameScope(ctx);
  const outer = writeNameLocation(nameId, ctx)!;
  pushLocalNameScope(ctx);
  const inner = writeNameLocation(nameId, ctx)!;
  expect(inner).not.toBe(outer);
  expect(ctx.nameLocationKinds[outer]).toBe(NAME_LOCATION_LOCAL);
  expect(ctx.nameLocationKinds[inner]).toBe(NAME_LOCATION_LOCAL);
  expect(ctx.nameLocationSlots[outer]).toBe(0);
  expect(ctx.nameLocationSlots[inner]).toBe(1);
  popLocalNameScope(ctx);
  expect(readNameLocation(nameId, ctx)).toBe(outer);
});
