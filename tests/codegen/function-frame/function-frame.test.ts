import { expect, test } from "bun:test";
import { Bytes } from "../../../node_modules/bytes";
import { createContext } from "../../../node_modules/codegen/context";
import { createParseContext } from "../../../node_modules/parser/parse";
import {
  NAME_LOCATION_GLOBAL, NAME_LOCATION_LOCAL, readLocalNameSlot, writeLocalNameSlot,
  pushLocalNameScope, popLocalNameScope, writeGlobalNameRegister, readGlobalNameRegister,
  readGlobalNameOffset, readNameLocation, writeNameLocation, writeIntern,
} from "../../../node_modules/codegen/name";
import { loadNameLocation, storeNameLocation } from "../../../node_modules/codegen/local-storage";

function createSymbolContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}
import {
  compileFunctionFrameEpilogue, compileFunctionFramePrologue, loadLocalSlot, storeLocalSlot,
  loadSpillSlot, storeSpillSlot, loadControlFlowSlot, storeControlFlowSlot,
} from "../../../node_modules/codegen/frame-storage";
import {
  controlFlowFrameOffset, createFunctionFrameLayout, localFrameOffset, spillFrameSlotOffset,
} from "../../../node_modules/codegen/frame-layout";

test("local and spill slots occupy disjoint rbp-relative ranges", () => {
  const ctx = createSymbolContext();
  createFunctionFrameLayout(3, 2, 0, ctx);
  expect([
    ctx.functionFrameLocalSlotCount, ctx.functionFrameControlFlowSlotCount,
    ctx.functionFrameSpillSlotCount, ctx.functionFrameSlotCount,
    ctx.functionFrameSize, ctx.functionFrameStackAllocationSize,
  ]).toEqual([3, 0, 2, 5, 80, 40]);
  expect([0, 1, 2].map(slot => localFrameOffset(slot, ctx))).toEqual([-48, -56, -64]);
  expect([0, 1].map(slot => spillFrameSlotOffset(slot, ctx))).toEqual([-72, -80]);
});

test("function frames reserve ABI-aligned space for odd slot counts", () => {
  const ctx = createSymbolContext();
  for (const [locals, expectedSize, expectedAllocation] of [
    [0, 48, 8], [1, 48, 8], [2, 64, 24], [3, 64, 24],
  ]) {
    createFunctionFrameLayout(locals, 0, 0, ctx);
    expect(ctx.functionFrameSize).toBe(expectedSize);
    expect(ctx.functionFrameStackAllocationSize).toBe(expectedAllocation);
  }
});

test("frame layout rejects invalid counts and out-of-range slots", () => {
  const ctx = createSymbolContext();
  expect(() => createFunctionFrameLayout(-1, 0, 0, ctx)).toThrow("invalid local slot count");
  expect(() => createFunctionFrameLayout(0, 1.5, 0, ctx)).toThrow("invalid spill slot count");
  createFunctionFrameLayout(1, 1, 0, ctx);
  expect(() => localFrameOffset(1, ctx)).toThrow("invalid local slot");
  expect(() => spillFrameSlotOffset(1, ctx)).toThrow("invalid spill slot");
  expect(() => controlFlowFrameOffset(0, ctx)).toThrow("invalid control-flow slot");
});

test("local stack-slot identity is independent of the physical register limit", () => {
  const ctx = createSymbolContext();
  ctx.localNames = [];
  const names = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"];
  for (let i = 0; i < names.length; i++)
    expect(writeLocalNameSlot(writeIntern(names[i], ctx), ctx)).toBe(i);
  expect(ctx.localNames).toHaveLength(7);
  expect(readLocalNameSlot(writeIntern("eta", ctx), ctx)).toBe(6);
  expect(readLocalNameSlot(writeIntern("missing", ctx), ctx)).toBeUndefined();
});

test("shadowed locals receive distinct slots and resolve by lexical scope", () => {
  const ctx = createSymbolContext();
  ctx.localNames = [];
  const name = writeIntern("value", ctx);
  pushLocalNameScope(ctx);
  const outer = writeLocalNameSlot(name, ctx);
  pushLocalNameScope(ctx);
  const inner = writeLocalNameSlot(name, ctx);
  expect(outer).toBe(0);
  expect(inner).toBe(1);
  expect(readLocalNameSlot(name, ctx)).toBe(1);
  expect(ctx.localNameScopeStarts).toEqual([0, 1]);
  expect(ctx.localNameScopeCounts).toEqual([1, 1]);
  expect(ctx.localNameScopeSlots).toEqual([0, 1]);
  popLocalNameScope(ctx);
  expect(readLocalNameSlot(name, ctx)).toBe(0);
  expect(ctx.localNames).toEqual([name, name]);
  expect(ctx.localNameScopeStarts).toEqual([0]);
  expect(ctx.localNameScopeCounts).toEqual([1]);
  expect(ctx.localNameScopeSlots).toEqual([0]);
});

test("local slot access emits rbp-relative loads and stores", () => {
  const loadContext = createSymbolContext();
  const storeContext = createSymbolContext();
  createFunctionFrameLayout(2, 0, 0, loadContext);
  createFunctionFrameLayout(2, 0, 0, storeContext);
  loadLocalSlot(0, 0, loadContext);
  storeLocalSlot(0, 1, storeContext);
  expect(Array.from(loadContext.instructs.buffer.slice(0, loadContext.instructs.length)))
    .toEqual([0x48, 0x8b, 0x45, 0xd0]);
  expect(Array.from(storeContext.instructs.buffer.slice(0, storeContext.instructs.length)))
    .toEqual([0x48, 0x89, 0x4d, 0xd0]);
});

test("global register bindings and local slot identities use separate storage", () => {
  const ctx = createSymbolContext();
  const globalId = writeIntern("globalValue", ctx);
  const globalRegister = writeGlobalNameRegister(globalId, ctx);
  ctx.localNames = [];
  const localId = writeIntern("localValue", ctx);
  expect(writeLocalNameSlot(localId, ctx)).toBe(0);
  expect(readGlobalNameRegister(globalId, ctx)).toBe(globalRegister);
  expect(readGlobalNameRegister(localId, ctx)).toBeUndefined();
  expect(readLocalNameSlot(globalId, ctx)).toBeUndefined();
  expect(readLocalNameSlot(localId, ctx)).toBe(0);
  expect(ctx.currentParseContext!.identifiers!).toContain(globalId);
  expect(ctx.localNames).toEqual([localId]);
});

test("function frame prologue and epilogue establish and restore rbp", () => {
  const prologue = createSymbolContext();
  const epilogue = createSymbolContext();
  createFunctionFrameLayout(2, 0, 0, prologue);
  createFunctionFrameLayout(2, 0, 0, epilogue);
  compileFunctionFramePrologue(prologue);
  compileFunctionFrameEpilogue(epilogue);
  expect(Array.from(prologue.instructs.buffer.slice(0, prologue.instructs.length))).toEqual([
    0x55, 0x48, 0x89, 0xe5, 0x53, 0x41, 0x54, 0x41, 0x55, 0x41, 0x56, 0x41, 0x57,
    0x48, 0x83, 0xec, 0x18,
  ]);
  expect(Array.from(epilogue.instructs.buffer.slice(0, epilogue.instructs.length))).toEqual([
    0x48, 0x83, 0xc4, 0x18, 0x41, 0x5f, 0x41, 0x5e, 0x41, 0x5d, 0x41, 0x5c, 0x5b, 0x5d,
  ]);
});

test("name locations preserve local slots separately from global registers", () => {
  const ctx = createSymbolContext();
  const globalId = writeIntern("globalValue", ctx);
  const global = writeNameLocation(globalId, ctx);
  expect(global).toBeDefined();
  expect(ctx.nameLocationKinds[global!]).toBe(NAME_LOCATION_GLOBAL);
  expect(ctx.nameLocationSlots[global!]).toBe(-1);
  expect(ctx.nameLocationOffsets[global!]).toBe(11);
  expect(ctx.nameLocationRegisters[global!]).toBe(12);
  ctx.localNames = [];
  const names = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"];
  for (let i = 0; i < names.length; i++) {
    const id = writeIntern(names[i], ctx);
    const location = writeNameLocation(id, ctx);
    expect(location).toBeDefined();
    expect(ctx.nameLocationKinds[location!]).toBe(NAME_LOCATION_LOCAL);
    expect(ctx.nameLocationSlots[location!]).toBe(i);
    expect(readNameLocation(id, ctx)).toBe(location);
  }
  expect(readNameLocation(globalId, ctx)).toBe(global);
  expect(ctx.currentParseContext!.identifiers!).toContain(globalId);
  expect(readGlobalNameOffset(globalId, ctx)).toBe(11);
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(ctx.internPool.length).toBe(52);
  expect(ctx.localNames).toHaveLength(7);
});

test("function scopes resolve globals while declarations can shadow them", () => {
  const ctx = createSymbolContext();
  const globalId = writeIntern("shared", ctx);
  const global = writeNameLocation(globalId, ctx);
  ctx.localNames = [];
  pushLocalNameScope(ctx);
  expect(readNameLocation(globalId, ctx)).toBe(global);
  expect(ctx.localNames).toEqual([]);
  const shadow = writeNameLocation(globalId, ctx);
  expect(shadow).toBeDefined();
  expect(ctx.nameLocationKinds[shadow!]).toBe(NAME_LOCATION_LOCAL);
  expect(ctx.nameLocationSlots[shadow!]).toBe(0);
  expect(readNameLocation(globalId, ctx)).toBe(shadow);
});

test("global data slots grow beyond the legacy register set", () => {
  const ctx = createSymbolContext();
  const locations: number[] = [];
  for (let i = 0; i < 100; i++) {
    const location = writeNameLocation(writeIntern(`global_${i}`, ctx), ctx);
    if (location === undefined) throw new Error("global name has no location");
    locations.push(location);
  }
  expect(locations).toHaveLength(100);
  expect(ctx.nameLocationKinds[locations[0]]).toBe(NAME_LOCATION_GLOBAL);
  expect(ctx.nameLocationOffsets[locations[0]]).toBe(8);
  expect(locations.every((location, index) =>
    ctx.nameLocationKinds[location] === NAME_LOCATION_GLOBAL &&
    (index === 0 || ctx.nameLocationOffsets[location] >=
      ctx.nameLocationOffsets[locations[index - 1]] + 8),
  )).toBe(true);
  expect(ctx.nameLocationRegisters[locations[6]]).toBe(-1);
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(ctx.currentParseContext!.identifiers!.length);
  expect(ctx.currentParseContext!.identifiers!.filter(id => readGlobalNameOffset(id, ctx) !== undefined)).toHaveLength(100);
  expect(ctx.internPool.length).toBeGreaterThanOrEqual(800);
  expect(ctx.currentParseContext!.identifiers!.filter(id => readGlobalNameRegister(id, ctx) !== undefined)).toHaveLength(6);
});

test("canonical name locations load and store through their SoA rows", () => {
  const localLoad = createSymbolContext();
  const localStore = createSymbolContext();
  localLoad.localNames = [];
  localStore.localNames = [];
  createFunctionFrameLayout(2, 0, 0, localLoad);
  createFunctionFrameLayout(2, 0, 0, localStore);
  writeNameLocation(writeIntern("first", localLoad), localLoad);
  const localLoadRow = writeNameLocation(writeIntern("second", localLoad), localLoad)!;
  loadNameLocation(0, localLoadRow, localLoad);
  const localStoreRow = writeNameLocation(writeIntern("first", localStore), localStore)!;
  storeNameLocation(localStoreRow, 1, localStore);
  expect(Array.from(localLoad.instructs.buffer.slice(0, localLoad.instructs.length)))
    .toEqual([0x48, 0x8b, 0x45, 0xc8]);
  expect(Array.from(localStore.instructs.buffer.slice(0, localStore.instructs.length)))
    .toEqual([0x48, 0x89, 0x4d, 0xd0]);

  const globalLoad = createSymbolContext();
  const globalLoadRow = writeNameLocation(writeIntern("globalLoad", globalLoad), globalLoad)!;
  globalLoad.nameLocationOffsets[globalLoadRow] = 16;
  globalLoad.nameLocationRegisters[globalLoadRow] = -1;
  loadNameLocation(0, globalLoadRow, globalLoad);
  const globalStore = createSymbolContext();
  const globalStoreRow = writeNameLocation(writeIntern("globalStore", globalStore), globalStore)!;
  globalStore.nameLocationOffsets[globalStoreRow] = 24;
  globalStore.nameLocationRegisters[globalStoreRow] = -1;
  storeNameLocation(globalStoreRow, 0, globalStore);
  expect(Array.from(globalLoad.instructs.buffer.slice(0, globalLoad.instructs.length)))
    .toEqual([0x41, 0xba, 0, 0, 0, 0, 0x49, 0x8b, 0x02]);
  expect(Array.from(globalStore.instructs.buffer.slice(0, globalStore.instructs.length)))
    .toEqual([0x41, 0xba, 0, 0, 0, 0, 0x49, 0x89, 0x02]);
  expect(globalLoad.patchIndexes).toEqual([16]);
  expect(globalStore.patchIndexes).toEqual([24]);

  const noFrame = createSymbolContext();
  noFrame.localNames = [];
  const localRow = writeNameLocation(writeIntern("noFrame", noFrame), noFrame)!;
  expect(() => loadNameLocation(0, localRow, noFrame))
    .toThrow("local name load requires an active function frame");
});

test("active function frames never treat rbp as a cached global register", () => {
  const ctx = createSymbolContext();
  let framePointerGlobal = -1;
  let framePointerLocation = -1;
  for (let i = 0; i < 6; i++) {
    const id = writeIntern(`global${i}`, ctx);
    const location = writeNameLocation(id, ctx)!;
    if (i === 5) {
      expect(ctx.nameLocationKinds[location]).toBe(NAME_LOCATION_GLOBAL);
      expect(ctx.nameLocationRegisters[location]).toBe(5);
      framePointerGlobal = id;
      framePointerLocation = location;
    }
  }
  createFunctionFrameLayout(0, 0, 0, ctx);
  expect(readNameLocation(framePointerGlobal, ctx)).toBe(framePointerLocation);
  expect(ctx.nameLocationRegisters[framePointerLocation]).toBe(-1);
});

test("control-flow state loads and stores through rbp-relative frame slots", () => {
  const loadContext = createSymbolContext();
  const storeContext = createSymbolContext();
  createFunctionFrameLayout(2, 1, 3, loadContext);
  createFunctionFrameLayout(2, 1, 3, storeContext);
  expect(controlFlowFrameOffset(0, loadContext)).toBe(-64);
  expect(controlFlowFrameOffset(2, loadContext)).toBe(-80);
  loadControlFlowSlot(0, 1, loadContext);
  storeControlFlowSlot(1, 1, storeContext);
  expect(Array.from(loadContext.instructs.buffer.slice(0, loadContext.instructs.length)))
    .toEqual([0x48, 0x8b, 0x45, 0xb8]);
  expect(Array.from(storeContext.instructs.buffer.slice(0, storeContext.instructs.length)))
    .toEqual([0x48, 0x89, 0x4d, 0xb8]);
  expect(() => controlFlowFrameOffset(3, loadContext)).toThrow("invalid control-flow slot");
});

test("spill loads and stores use the range after locals and control-flow state", () => {
  const loadContext = createSymbolContext();
  const storeContext = createSymbolContext();
  createFunctionFrameLayout(2, 1, 3, loadContext);
  createFunctionFrameLayout(2, 1, 3, storeContext);
  loadSpillSlot(0, 0, loadContext);
  storeSpillSlot(0, 1, storeContext);
  expect(spillFrameSlotOffset(0, loadContext)).toBe(-88);
  expect(Array.from(loadContext.instructs.buffer.slice(0, loadContext.instructs.length)))
    .toEqual([0x48, 0x8b, 0x45, 0xa8]);
  expect(Array.from(storeContext.instructs.buffer.slice(0, storeContext.instructs.length)))
    .toEqual([0x48, 0x89, 0x4d, 0xa8]);
});

test("global register cache shares identifier payloads with constants and functions", () => {
  const ctx = createSymbolContext();
  const name = writeIntern("registerOnly", ctx);
  expect(writeGlobalNameRegister(name, ctx)).toBe(12);
  expect(readGlobalNameOffset(name, ctx)).toBeUndefined();
  const location = writeNameLocation(name, ctx);
  expect(location).toBeDefined();
  expect(ctx.nameLocationKinds[location!]).toBe(NAME_LOCATION_GLOBAL);
  expect(ctx.nameLocationRegisters[location!]).toBe(12);
  expect(readGlobalNameRegister(name, ctx)).toBe(12);
  expect(ctx.currentParseContext!.identifiers!).toEqual([name]);
  expect(ctx.currentParseContext!.identifierValues!).toHaveLength(1);
});
