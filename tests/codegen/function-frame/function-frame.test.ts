import { expect, test } from "bun:test";
import { createContext } from "../../../node_modules/codegen/context";
import { collectFunctions } from "../../../node_modules/codegen/functions";
import { SyntaxKind } from "../../../node_modules/syntax";
import { parse } from "../../harness";
import { readLocalNameSlot, writeLocalNameSlot, pushLocalNameScope, popLocalNameScope, writeGlobalNameRegister, readGlobalNameRegister, readGlobalNameOffset, readNameLocation, writeNameLocation, writeIntern } from "../../../node_modules/codegen/name";
import { loadNameLocation, storeNameLocation } from "../../../node_modules/codegen/local-storage";
import { compileFunctionFrameEpilogue, compileFunctionFramePrologue, loadLocalSlot, storeLocalSlot, loadSpillSlot, storeSpillSlot } from "../../../node_modules/codegen/frame-storage";
import {
  controlFlowFrameOffset,
  createFunctionFrameLayout,
  localFrameOffset,
  spillFrameSlotOffset,
} from "../../../node_modules/codegen/frame-layout";

test("local and spill slots occupy disjoint rbp-relative ranges", () => {
  const frame = createFunctionFrameLayout(3, 2);

  expect(frame).toEqual({
    localSlots: 3,
    controlFlowSlots: 0,
    spillSlots: 2,
    slotCount: 5,
    frameSize: 80,
    stackAllocationSize: 40,
  });
  expect([0, 1, 2].map((slot) => localFrameOffset(frame, slot))).toEqual([-48, -56, -64]);
  expect([0, 1].map((slot) => spillFrameSlotOffset(frame, slot))).toEqual([-72, -80]);
});

test("function frames reserve ABI-aligned space for odd slot counts", () => {
  expect(createFunctionFrameLayout(0, 0)).toMatchObject({ frameSize: 48, stackAllocationSize: 8 });
  expect(createFunctionFrameLayout(1, 0)).toMatchObject({ frameSize: 48, stackAllocationSize: 8 });
  expect(createFunctionFrameLayout(2, 0)).toMatchObject({ frameSize: 64, stackAllocationSize: 24 });
  expect(createFunctionFrameLayout(3, 0)).toMatchObject({ frameSize: 64, stackAllocationSize: 24 });
});

test("frame layout rejects invalid counts and out-of-range slots", () => {
  expect(() => createFunctionFrameLayout(-1, 0)).toThrow("invalid local slot count");
  expect(() => createFunctionFrameLayout(0, 1.5)).toThrow("invalid spill slot count");

  const frame = createFunctionFrameLayout(1, 1);
  expect(() => localFrameOffset(frame, 1)).toThrow("invalid local slot");
  expect(() => spillFrameSlotOffset(frame, 1)).toThrow("invalid spill slot");
});

test("local stack-slot identity is independent of the physical register limit", () => {
  const ctx = createContext();
  ctx.localNames = [];
  const names = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"];

  for (let i = 0; i < names.length; i++) {
    const id = writeIntern(names[i], ctx);
    expect(writeLocalNameSlot(id, ctx)).toBe(i);
  }

  expect(ctx.localNames).toHaveLength(7);
  expect(readLocalNameSlot(writeIntern("eta", ctx), ctx)).toBe(6);
  expect(readLocalNameSlot(writeIntern("missing", ctx), ctx)).toBeUndefined();
});

test("shadowed locals receive distinct slots and resolve by lexical scope", () => {
  const ctx = createContext();
  ctx.localNames = [];
  const name = writeIntern("value", ctx);

  pushLocalNameScope(ctx);
  const outer = writeLocalNameSlot(name, ctx);
  pushLocalNameScope(ctx);
  const inner = writeLocalNameSlot(name, ctx);

  expect(outer).toBe(0);
  expect(inner).toBe(1);
  expect(readLocalNameSlot(name, ctx)).toBe(1);

  popLocalNameScope(ctx);
  expect(readLocalNameSlot(name, ctx)).toBe(0);
  expect(ctx.localNames).toEqual([name, name]);
});

test("local slot access emits rbp-relative loads and stores", () => {
  const frame = createFunctionFrameLayout(2, 0);
  const loadContext = createContext();
  const storeContext = createContext();

  loadLocalSlot(0, 0, frame, loadContext);
  storeLocalSlot(0, 1, frame, storeContext);

  expect(Array.from(loadContext.instructs.buffer.slice(0, loadContext.instructs.length))).toEqual([0x48, 0x8b, 0x45, 0xd0]);
  expect(Array.from(storeContext.instructs.buffer.slice(0, storeContext.instructs.length))).toEqual([0x48, 0x89, 0x4d, 0xd0]);
});

test("global register bindings and local slot identities use separate storage", () => {
  const ctx = createContext();
  const globalId = writeIntern("globalValue", ctx);
  const globalRegister = writeGlobalNameRegister(globalId, ctx);

  ctx.localNames = [];
  const localId = writeIntern("localValue", ctx);
  expect(writeLocalNameSlot(localId, ctx)).toBe(0);

  expect(readGlobalNameRegister(globalId, ctx)).toBe(globalRegister);
  expect(readGlobalNameRegister(localId, ctx)).toBeUndefined();
  expect(readLocalNameSlot(globalId, ctx)).toBeUndefined();
  expect(readLocalNameSlot(localId, ctx)).toBe(0);
  expect(ctx.identifiers).toContain(globalId);
  expect(ctx.localNames).toEqual([localId]);
});

test("function frame prologue and epilogue establish and restore rbp", () => {
  const frame = createFunctionFrameLayout(2, 0);
  const prologue = createContext();
  const epilogue = createContext();

  compileFunctionFramePrologue(frame, prologue);
  compileFunctionFrameEpilogue(frame, epilogue);

  expect(Array.from(prologue.instructs.buffer.slice(0, prologue.instructs.length))).toEqual([
    0x55,                         // push rbp
    0x48, 0x89, 0xe5,             // mov rbp, rsp
    0x53, 0x41, 0x54, 0x41, 0x55, 0x41, 0x56, 0x41, 0x57,
    0x48, 0x83, 0xec, 0x18, // sub rsp, 24 (sign-extended imm8)
  ]);
  expect(Array.from(epilogue.instructs.buffer.slice(0, epilogue.instructs.length))).toEqual([
    0x48, 0x83, 0xc4, 0x18, // add rsp, 24 (sign-extended imm8)
    0x41, 0x5f, 0x41, 0x5e, 0x41, 0x5d, 0x41, 0x5c, 0x5b, 0x5d,
  ]);
});

test("name locations preserve local slots separately from global registers", () => {
  const ctx = createContext();
  const globalId = writeIntern("globalValue", ctx);
  const global = writeNameLocation(globalId, ctx);
  expect(global).toEqual({ kind: "global", slot: -1, offset: 11, register: 12 });

  ctx.localNames = [];
  const names = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"];
  for (let i = 0; i < names.length; i++) {
    const id = writeIntern(names[i], ctx);
    expect(writeNameLocation(id, ctx)).toEqual({ kind: "local", slot: i, register: -1, offset: -1 });
    expect(readNameLocation(id, ctx)).toEqual({ kind: "local", slot: i, register: -1, offset: -1 });
  }

  expect(readNameLocation(globalId, ctx)).toEqual({ kind: "global", slot: -1, offset: 11, register: 12 });
  expect(ctx.identifiers).toContain(globalId);
  const identifierIndex = ctx.identifiers.indexOf(globalId);
  expect(identifierIndex).toBeGreaterThanOrEqual(0);
  expect(readGlobalNameOffset(globalId, ctx)).toBe(11);
  expect(ctx.identifierValues).toHaveLength(ctx.identifiers.length);
  expect(ctx.internPool.length).toBe(52);
  expect(ctx.localNames).toHaveLength(7);
});

test("function scopes resolve globals while declarations can shadow them", () => {
  const ctx = createContext();
  const globalId = writeIntern("shared", ctx);
  const global = writeNameLocation(globalId, ctx);
  ctx.localNames = [];
  pushLocalNameScope(ctx);

  expect(readNameLocation(globalId, ctx)).toEqual(global);
  expect(ctx.localNames).toEqual([]);

  const shadow = writeNameLocation(globalId, ctx);
  expect(shadow).toEqual({ kind: "local", slot: 0, register: -1, offset: -1 });
  expect(readNameLocation(globalId, ctx)).toEqual(shadow);
});

test("global data slots grow beyond the legacy register set", () => {
  const ctx = createContext();
  const locations = [];
  for (let i = 0; i < 100; i++) {
    const id = writeIntern(`global_${i}`, ctx);
    locations.push(writeNameLocation(id, ctx));
  }

  expect(locations).toHaveLength(100);
  expect(locations[0]).toEqual({ kind: "global", slot: -1, offset: 8, register: 12 });
  expect(locations.every((location, index) =>
    location?.kind === "global" && (index === 0 || location.offset >= (locations[index - 1] as { kind: "global"; offset: number }).offset + 8),
  )).toBe(true);
  expect(locations[6]?.kind === "global" ? locations[6].register : undefined).toBeUndefined();
  expect(ctx.identifierValues).toHaveLength(ctx.identifiers.length);
  expect(ctx.identifiers.filter((id) => readGlobalNameOffset(id, ctx) !== undefined)).toHaveLength(100);
  expect(ctx.internPool.length).toBeGreaterThanOrEqual(800);
  expect(ctx.identifiers.filter((id) => readGlobalNameRegister(id, ctx) !== undefined)).toHaveLength(6);
});

test("canonical name locations load and store through their actual storage", () => {
  const frame = createFunctionFrameLayout(2, 0);
  const localLoad = createContext();
  const localStore = createContext();
  loadNameLocation(0, { kind: "local", slot: 1 }, frame, localLoad);
  storeNameLocation({ kind: "local", slot: 0, register: -1, offset: -1 }, 1, frame, localStore);
  expect(Array.from(localLoad.instructs.buffer.slice(0, localLoad.instructs.length))).toEqual([
    0x48, 0x8b, 0x45, 0xc8,
  ]);
  expect(Array.from(localStore.instructs.buffer.slice(0, localStore.instructs.length))).toEqual([
    0x48, 0x89, 0x4d, 0xd0,
  ]);

  const globalLoad = createContext();
  const globalStore = createContext();
  loadNameLocation(0, { kind: "global", offset: 16 }, undefined, globalLoad);
  storeNameLocation({ kind: "global", offset: 24 }, 0, undefined, globalStore);
  expect(Array.from(globalLoad.instructs.buffer.slice(0, globalLoad.instructs.length))).toEqual([
    0x41, 0xba, 0, 0, 0, 0, 0x49, 0x8b, 0x02,
  ]);
  expect(Array.from(globalStore.instructs.buffer.slice(0, globalStore.instructs.length))).toEqual([
    0x41, 0xba, 0, 0, 0, 0, 0x49, 0x89, 0x02,
  ]);
  expect(globalLoad.patchIndexes).toEqual([16]);
  expect(globalStore.patchIndexes).toEqual([24]);
  expect(() => loadNameLocation(0, { kind: "local", slot: 0, register: -1, offset: -1 }, undefined, createContext()))
    .toThrow("local name load requires an active function frame");
});

test("active function frames never treat rbp as a cached global register", () => {
  const ctx = createContext();
  let framePointerGlobal = -1;
  for (let i = 0; i < 6; i++) {
    const id = writeIntern(`global${i}`, ctx);
    const location = writeNameLocation(id, ctx);
    if (i === 5) {
      expect(location).toMatchObject({ kind: "global", register: 5 });
      framePointerGlobal = id;
    }
  }

  ctx.functionFrame = createFunctionFrameLayout(0, 0);
  expect(readNameLocation(framePointerGlobal, ctx)).toMatchObject({
    kind: "global",
    register: -1,
  });
});


test("control-flow state loads and stores through rbp-relative function-frame slots", () => {
  const frame = createFunctionFrameLayout(2, 1, 3);
  const loadContext = createContext();
  const storeContext = createContext();

  expect(controlFlowFrameOffset(frame, 0)).toBe(-64);
  expect(controlFlowFrameOffset(frame, 2)).toBe(-80);

  loadNameLocation(0, { kind: "control-flow", slot: 1 }, frame, loadContext);
  storeNameLocation({ kind: "control-flow", slot: 1 }, 1, frame, storeContext);

  expect(Array.from(loadContext.instructs.buffer.slice(0, loadContext.instructs.length)))
    .toEqual([0x48, 0x8b, 0x45, 0xb8]);
  expect(Array.from(storeContext.instructs.buffer.slice(0, storeContext.instructs.length)))
    .toEqual([0x48, 0x89, 0x4d, 0xb8]);
  expect(() => controlFlowFrameOffset(frame, 3)).toThrow("invalid control-flow slot");
});


test("spill loads and stores use the range after locals and control-flow state", () => {
  const frame = createFunctionFrameLayout(2, 1, 3);
  const loadContext = createContext();
  const storeContext = createContext();

  loadSpillSlot(0, 0, frame, loadContext);
  storeSpillSlot(0, 1, frame, storeContext);

  expect(spillFrameSlotOffset(frame, 0)).toBe(-88);
  expect(Array.from(loadContext.instructs.buffer.slice(0, loadContext.instructs.length)))
    .toEqual([0x48, 0x8b, 0x45, 0xa8]);
  expect(Array.from(storeContext.instructs.buffer.slice(0, storeContext.instructs.length)))
    .toEqual([0x48, 0x89, 0x4d, 0xa8]);
});


test("global register cache shares identifier payloads with constants and functions", () => {
  const ctx = createContext();
  const name = writeIntern("registerOnly", ctx);
  expect(writeGlobalNameRegister(name, ctx)).toBe(12);
  expect(readGlobalNameOffset(name, ctx)).toBeUndefined();
  const location = writeNameLocation(name, ctx);
  expect(location?.kind).toBe("global");
  expect(readGlobalNameRegister(name, ctx)).toBe(12);
  expect(ctx.identifiers).toEqual([name]);
  expect(ctx.identifierValues).toHaveLength(1);
});
