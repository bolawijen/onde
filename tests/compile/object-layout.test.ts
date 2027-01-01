import { expect, test } from "bun:test";
import { compile } from "../harness";
import { objectPropertySlot, PROP_NUMBER, PROP_OBJECT, PROP_STRING } from "../../node_modules/codegen/tables";
import { readIntern } from "../../node_modules/codegen/name";
import { objectAccess } from "../../node_modules/codegen/object";

test("object access resolves nested property paths from strings", () => {
  const ctx = compile("const state = { nested: { value: 1 } };");
  expect(objectAccess("state", ["nested", "value"], ctx)?.offset).toBe(0);
});

test("conditional object returns reuse the nested Bytes layout", () => {
  const ctx = compile("function createContext(flag) { return flag ? { bytes: new Bytes(8) } : { bytes: new Bytes(16) }; }");
  const layout = ctx.funcReturnLayouts[0];
  const slot = objectPropertySlot(layout, "bytes", ctx);
  const childLayout = ctx.objectPropObjectIds[slot];
  const childStart = ctx.objectPropStarts[childLayout];
  const bufferLayout = ctx.objectPropObjectIds[childStart];
  const bufferStart = ctx.objectPropStarts[bufferLayout];

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_OBJECT);
  expect(childLayout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropStarts).toHaveLength(3);
  expect(ctx.objectPropCounts[childLayout]).toBe(3);
  expect(ctx.objectPropValueTypes[childStart]).toBe(PROP_OBJECT);
  expect(ctx.objectPropNames[childStart]).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropCounts[bufferLayout]).toBe(1);
  expect(ctx.objectPropValueTypes[bufferStart]).toBe(PROP_NUMBER);
});


test("compound numeric property assignment preserves the receiver property type", () => {
  const ctx = compile(`
    let state = { count: 4 };
    let delta = 3;
    state.count += delta;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const countSlot = objectPropertySlot(layout, "count", ctx);

  expect(ctx.objectPropValueTypes[countSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[countSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("string property addition widens a numeric receiver to string", () => {
  const ctx = compile(`
    let state = { label: 4 };
    state.label += "!";
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(ctx.objectPropValues[labelSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("numeric addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    state.enabled += 1;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("numeric identifier addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += delta;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("boolean literal addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    state.enabled += false;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("boolean identifier addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = false;
    state.enabled += delta;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("signed numeric literal addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    state.enabled += -2;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("unary numeric identifier addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += -delta;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("parenthesized numeric identifier addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += (delta);
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("parenthesized unary numeric identifier addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += (-delta);
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("numeric type assertion addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += delta as number;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("bitwise-not numeric identifier addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += ~delta;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("numeric binary expression addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += delta * 3;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("nested parenthesized numeric binary expression widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += (delta * (1 + 2));
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("exponentiation operand addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let base = 2;
    let exponent = 3;
    state.enabled += base ** exponent;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("conditional numeric addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let flag = true;
    let delta = 2;
    state.enabled += flag ? delta : 3;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("postfix numeric operand addition widens a boolean property to number", () => {
  const ctx = compile(`
    let state = { enabled: true };
    let delta = 2;
    state.enabled += delta++;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);

  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[enabledSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("logical string addition follows a statically selected operand", () => {
  const ctx = compile(`
    let state = { label: 4 };
    state.label += true && "!";
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("mixed logical operands compile through the source expression reader", () => {
  const ctx = compile("let flag = 0; if (flag && 1) { flag = 2; }");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("conditional string addition matches a statically known true branch", () => {
  const ctx = compile(`
    let state = { label: 4 };
    state.label += true ? "!" : 1;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("conditional string addition matches a statically known false branch", () => {
  const ctx = compile(`
    let state = { label: 4 };
    state.label += false ? 1 : "!";
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source postfix increment and decrement update object properties", () => {
  const ctx = compile(`
    let state = { angle: 0 };
    state.angle++;
    state.angle--;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const angleSlot = objectPropertySlot(layout, "angle", ctx);

  expect(ctx.objectPropValueTypes[angleSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[angleSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("nested object layouts remain available alongside function declarations", () => {
  const ctx = compile(`
    function identity(value) { return value; }
    const holder = { child: { value: 30 } };
  `);

  expect(objectAccess("holder", ["child", "value"], ctx)?.offset).toBe(0);
  expect(ctx.funcOffsets).toHaveLength(1);
});

test("table property assignments reuse nested object layout offsets", async () => {
  const ctx = compile(`
    let state = { value: 1, nested: { value: 2 } };
    state.value = 7;
    state.nested.value += 3;
    state.nested.value++;
    state.nested = { value: 9 };
    state.nested.value = 10;
    const replacement = { value: 20 };
    state.nested = replacement;
    state.nested.value = 21;
    const holder = { child: { value: 30 } };
    state.nested = holder.child;
    state.nested.value = 31;
    function identity(value) { return value; }
    state.nested = identity(holder.child);
    state.nested.value = 32;
    identity(holder.child).value = 33;
    identity(holder.child as any).value;
    identity(holder.child!).value;
    identity(holder.child satisfies any).value;
    identity(holder.child).value++;
    ++identity(holder.child).value;
    state.nested = identity(holder).child;
    state.nested.value = 34;
    identity(holder).child.value;
    (identity)(holder.child).value;
    ((identity))(holder.child).value;
    (identity as any)(holder.child).value;
    (identity!)(holder.child).value;
    (identity(holder).child).value;
    (state.nested).value = 40;
    (state.nested).value++;
    ++(state.nested).value;
    (state.nested as any).value = 41;
    (state.nested!).value++;
    ((state.nested as any)!).value += 1;
    (state.nested as any).value;
    (state.nested!).value;
    ((state.nested as any)!).value;
    (identity(holder).child as any).value;
    (identity(holder).child!).value;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const valueSlot = objectPropertySlot(layout, "value", ctx);
  const nestedSlot = objectPropertySlot(layout, "nested", ctx);
  const nestedLayout = ctx.objectPropObjectIds[nestedSlot];
  const nestedValueSlot = objectPropertySlot(nestedLayout, "value", ctx);

  expect(ctx.objectPropValueTypes[valueSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValueTypes[nestedValueSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValueTypes[nestedSlot]).toBe(PROP_OBJECT);
  expect(ctx.objectPropObjectIds[nestedSlot]).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValues[valueSlot]).toBeUndefined();
  expect(ctx.objectPropValues[nestedValueSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("optional property chains reject unsupported syntax", () => {
  expect(() => compile("const state = { nested: { value: 1 } }; state?.nested.value;"))
    .toThrow();
  expect(() => compile("const data = new Bytes(4); data?.length;"))
    .toThrow();
});


test("string identifier addition widens a numeric property to string", () => {
  const ctx = compile(`
    let state = { label: 4 };
    let suffix = Bun.argv[2];
    state.label += suffix;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(ctx.objectPropValues[labelSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("conditional string identifier addition widens a numeric property to string", () => {
  const ctx = compile(`
    let state = { label: 4 };
    let flag = true;
    state.label += flag ? "!" : "?";
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.currentParseContext!.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(ctx.objectPropValues[labelSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});
