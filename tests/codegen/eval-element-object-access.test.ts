import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../src/name";
import { objectPropertySlot, PROP_NUMBER, PROP_OBJECT } from "../../src/codegen/tables";

test("AstTable SoA columns and Bytes fields expose their runtime lengths", () => {
  const ctx = compile(
    "function countAstColumns(table) { " +
    "return table.kinds.length + table.firstChildren.length + table.nextSiblings.length + " +
    "table.starts.length + table.operatorKinds.length + table.numericValues.length + " +
    "table.nameIds.length + table.literalStarts.length + table.literalLengths.length + " +
    "table.literalValid.length + table.parameterTypes.length + table.parameterInitializers.length + table.returnTypes.length + " +
    "table.flags.length + table.tails.length + table.owners.length + table.ends.length + " +
    "table.source.length + table.literalBytes.length; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("property reads from typed LinkedSource array elements use the record layout", () => {
  const ctx = compile(
    'type LinkedSource = { specifier: string; ast: number; sourceId?: string; importerId?: string }; ' +
    'function readSourceId(dependencies: LinkedSource[], index: number) { ' +
    'const dependency = dependencies[index]; return dependency.sourceId; }',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("local aliases of compiler context plugin columns retain indexed element access", () => {
  const ctx = compile(
    "function registerPluginFunctions(ctx, memberIndex) { " +
    "const names = ctx.modules[4]; " +
    "const functions = ctx.modules[5]; " +
    "return functions[memberIndex]; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("computed string and numeric keys read statically laid-out object properties", () => {
  const ctx = compile(
    'let state = { value: 7, 16: 8, nested: { inner: 9 }, "display-name": 10 }; ' +
    'const direct = state["value"]; ' +
    'const numeric = state[0x10]; ' +
    'const nested = state.nested["inner"]; ' +
    'const folded = state["display-" + "name"]; ' +
    'const directType = typeof state["value"]; ' +
    'const nestedType = typeof state.nested["inner"];',
  );
  const stateLayout = ctx.objectLayouts[readIntern("state", ctx)];
  const valueSlot = objectPropertySlot(stateLayout, "value", ctx);
  const numericSlot = objectPropertySlot(stateLayout, "16", ctx);
  const nestedSlot = objectPropertySlot(stateLayout, "nested", ctx);
  const nestedLayout = ctx.objectPropObjectIds[nestedSlot];
  const innerSlot = objectPropertySlot(nestedLayout, "inner", ctx);
  const displaySlot = objectPropertySlot(stateLayout, "display-name", ctx);

  expect(ctx.objectPropValueTypes[valueSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValueTypes[numericSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValueTypes[nestedSlot]).toBe(PROP_OBJECT);
  expect(ctx.objectPropValueTypes[innerSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValueTypes[displaySlot]).toBe(PROP_NUMBER);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("computed object reads return undefined for known missing own keys", () => {
  const ctx = compile(
    'let state = { value: 7 }; const missing = state["absent"]; ' +
    'const missingType = typeof state["absent"];',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("computed object reads reject keys that are only known at runtime", () => {
  const ctx = compile(
    'let state = { value: 7 }; ' +
    'function read(key: string) { return state[key]; }',
  );

  expect(Array.from(ctx.warnings).some(warning => warning.includes("ElementAccessExpression"))).toBe(true);
});

test("computed object reads do not reuse a mutated let string key", () => {
  const ctx = compile(
    'let key = "value"; let state = { value: 1, other: 2 }; ' +
    'key = "other"; const result = state[key];',
  );

  expect(Array.from(ctx.warnings).some(warning => warning.includes("ElementAccessExpression"))).toBe(true);
});

test("computed object reads require const bindings for identifier string keys", () => {
  const ctx = compile(
    'let key = "value"; let state = { value: 1 }; const result = state[key];',
  );

  expect(Array.from(ctx.warnings).some(warning => warning.includes("ElementAccessExpression"))).toBe(true);
});

test("computed object reads fold a const string alias", () => {
  const ctx = compile(
    'const key = "value"; let state = { value: 1 }; const result = state[key];',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("computed object reads do not fold an unchanged let string alias", () => {
  const ctx = compile(
    'let key = "value"; let state = { value: 1 }; const result = state[key];',
  );

  expect(Array.from(ctx.warnings).some(warning => warning.includes("ElementAccessExpression"))).toBe(true);
});

test("computed object reads do not fold a module const shadowed by a function parameter", () => {
  const ctx = compile(
    'const key = "value"; let state = { value: 1 }; ' +
    'function read(key: string) { return state[key]; }',
  );

  expect(Array.from(ctx.warnings).some(warning => warning.includes("ElementAccessExpression"))).toBe(true);
});

test("computed object reads do not fold a const declared inside a nested block", () => {
  const ctx = compile(
    'let state = { value: 1 }; if (true) { const key = "value"; } ' +
    'const result = state[key];',
  );

  expect(Array.from(ctx.warnings).some(warning => warning.includes("ElementAccessExpression"))).toBe(true);
});

test("fixed CompilerContext exposes exception and finalizer runtime arrays", () => {
  const ctx = compile(
    "function readExceptionState(ctx, index) { " +
    "const handlerCount = ctx.exceptionJumps.length; " +
    "const depthCount = ctx.exceptionFinallyDepths.length; " +
    "const finalizerCount = ctx.finallyStack.length; " +
    "const handler = ctx.exceptionJumps[index]; " +
    "return handlerCount + depthCount + finalizerCount; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});
