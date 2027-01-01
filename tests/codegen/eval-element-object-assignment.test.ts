import { expect, test } from "bun:test";
import { compile } from "../harness";
import { readIntern } from "../../node_modules/codegen/name";
import { objectPropertySlot, PROP_FLOAT, PROP_NUMBER, PROP_STRING } from "../../node_modules/codegen/tables";

test("computed object assignments update known own-property slots", () => {
  const ctx = compile(
    'let state = { value: 1, 16: 4, nested: { inner: 2 } }; ' +
    'state["value"] = 7; const key = "value"; state[key] = 9; ' +
    'state[0x10] = 12; state.nested["inner"] = 11; ' +
    'const valueType = typeof state["value"];',
  );
  const stateLayout = ctx.currentParseContext!.objectLayouts[readIntern("state", ctx)];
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
  const layout = ctx.currentParseContext!.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "count", ctx);

  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("computed object float compounds use SSE2 and promote integer slots", () => {
  const cases: Array<[string, string, number]> = [
    ['let state = { count: 1.5 }; state["count"] += 1;', "count", 0x58],
    ['let state = { count: 1 }; state["count"] += 1.5;', "count", 0x58],
    ['let state = { count: 1.5 }; state["count"] -= 1;', "count", 0x5c],
    ['let state = { count: 1.5 }; state["count"] *= 2;', "count", 0x59],
    ['let state = { count: 1 }; state["count"] /= 4;', "count", 0x5e],
  ];

  for (const [source, property, opcode] of cases) {
    const ctx = compile(source);
    const layout = ctx.currentParseContext!.objectLayouts[readIntern("state", ctx)];
    const slot = objectPropertySlot(layout, property, ctx);
    const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    let hasOpcode = false;
    for (let index = 0; index <= bytes.length - 4; index++) {
      if (bytes[index] === 0xf2 && bytes[index + 1] === 0x40 &&
          bytes[index + 2] === 0x0f && bytes[index + 3] === opcode) {
        hasOpcode = true;
        break;
      }
    }
    expect(Array.from(ctx.warnings), source).toEqual([]);
    expect(ctx.objectPropValueTypes[slot], source).toBe(PROP_FLOAT);
    expect(hasOpcode, source).toBe(true);
  }
});

test("computed object float compounds reject unsupported modulo without corrupting the slot", () => {
  const ctx = compile('let state = { count: 1.5 }; state["count"] %= 2;');
  const layout = ctx.currentParseContext!.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "count", ctx);

  expect(Array.from(ctx.warnings).length).toBeGreaterThan(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);
});

test("computed object string compounds retain the string property type", () => {
  const ctx = compile('let state = { name: "a" }; state["name"] += "b";');
  const layout = ctx.currentParseContext!.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "name", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_STRING);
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
