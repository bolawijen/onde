import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import {
  NAME_LOCATION_GLOBAL, NAME_LOCATION_LOCAL, readNameLocation, writeNameLocation,
  pushLocalNameScope, popLocalNameScope, writeIntern,
} from "../../node_modules/codegen/name";

function createSymbolContext() {
  const compileCtx = createContext();
  compileCtx.currentParseContext = createParseContext(new Bytes());
  return compileCtx;
}

test("name locations use stable rows in parallel storage columns", () => {
  const ctx = createSymbolContext();
  const nameId = writeIntern("value", ctx);
  const location = writeNameLocation(nameId, ctx);
  expect(typeof location).toBe("number");
  expect(location).toBe(0);
  expect(ctx.nameLocationKinds[location!]).toBe(NAME_LOCATION_GLOBAL);
  expect(ctx.nameLocationSlots[location!]).toBe(-1);
  expect(ctx.nameLocationOffsets[location!]).toBeGreaterThanOrEqual(0);
  expect(ctx.currentParseContext!.globalNameLocations![nameId]).toBe(location);
  expect(readNameLocation(nameId, ctx)).toBe(location);
  expect(ctx.nameLocationKinds).toHaveLength(ctx.nameLocationSlots.length);
  expect(ctx.nameLocationKinds).toHaveLength(ctx.nameLocationRegisters.length);
  expect(ctx.nameLocationKinds).toHaveLength(ctx.nameLocationOffsets.length);
});

test("shadowed local names keep distinct stable location rows", () => {
  const ctx = createSymbolContext();
  ctx.localNames = [];
  ctx.currentParseContext!.localNameLocations = [];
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
