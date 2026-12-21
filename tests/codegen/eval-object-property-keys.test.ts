import { expect, test } from "bun:test";
import { compile, parse } from "../harness";
import { staticElementPropertyKey } from "../../node_modules/codegen/element-property-key";
import { objectPropertyIntegerKey } from "../../node_modules/codegen/tables";
import { createContext } from "../../node_modules/codegen/context";
import { readIntern } from "../../node_modules/codegen/name";
import {
  objectPropertySlot, PROP_BOOLEAN, PROP_FLOAT, PROP_NUMBER, PROP_OBJECT, PROP_STRING, PROP_UNDEFINED, PROP_UNKNOWN,
} from "../../node_modules/codegen/tables";
import { SyntaxKind } from "../../node_modules/syntax";

test("native parser emits string and numeric object property names", () => {
  const ast = parse('let state = { "display-name": 7, 0x10: 8, 1.5: 9 };');

  expect(Array.from(ast.kinds).slice(0, ast.nodeCount)).toContain(SyntaxKind.StringLiteral);
  expect(Array.from(ast.kinds).slice(0, ast.nodeCount)).toContain(SyntaxKind.NumericLiteral);
});

test("object lowering materializes string and numeric property names", () => {
  const ctx = compile('let state = { "display-name": 7, 0x10: 8, 1.5: 9 };');
  const stateId = readIntern("state", ctx);
  const layout = ctx.objectLayouts[stateId];
  const label = objectPropertySlot(layout, "display-name", ctx);
  const hexKey = objectPropertySlot(layout, "16", ctx);
  const fractionKey = objectPropertySlot(layout, "1.5", ctx);

  expect(label).toBeGreaterThanOrEqual(0);
  expect(hexKey).toBeGreaterThanOrEqual(0);
  expect(fractionKey).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValues[label]).toBe(7);
  expect(ctx.objectPropValues[hexKey]).toBe(8);
  expect(ctx.objectPropValues[fractionKey]).toBe(9);
  expect([label, hexKey, fractionKey].map(slot => ctx.objectPropValueTypes[slot]))
    .toEqual([PROP_NUMBER, PROP_NUMBER, PROP_NUMBER]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("escaped string property names are decoded before interning", () => {
  const source = String.raw`let state = { "line\nkey": 12 };`;
  const ctx = compile(source);
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "line\nkey", ctx);

  expect(slot).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValues[slot]).toBe(12);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("equivalent numeric and string keys collapse to one last-write-wins slot", () => {
  const ctx = compile('let state = { 16: 1, "16": 2, 0x10: 3 };');
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "16", ctx);

  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(ctx.objectPropValues[slot]).toBe(3);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("safe integer property keys use numeric tokens without interning decimal names", () => {
  const ctx = compile('let state = { 16: 1, "16": 2, 0x10: 3, 0: 4, "0": 5 };');
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const key16 = objectPropertySlot(layout, "16", ctx);
  const key0 = objectPropertySlot(layout, "0", ctx);
  const start = ctx.objectPropStarts[layout];

  expect(key16).toBeGreaterThanOrEqual(0);
  expect(key0).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropCounts[layout]).toBe(2);
  expect(ctx.objectPropValues[key16]).toBe(3);
  expect(ctx.objectPropValues[key0]).toBe(5);
  expect(ctx.objectPropNames[start]).toBeLessThanOrEqual(-1);
  expect(ctx.objectPropNames[start + 1]).toBeLessThanOrEqual(-1);
  expect(readIntern("16", ctx)).toBe(-1);
  expect(readIntern("0", ctx)).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("non-canonical keys remain interned while the largest safe integer stays numeric", () => {
  const ctx = compile(
    'let state = { 1: 1, "01": 2, "1.0": 3, ' +
    '9007199254740991: 4, "9007199254740991": 5 };',
  );
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const one = objectPropertySlot(layout, "1", ctx);
  const leadingZero = objectPropertySlot(layout, "01", ctx);
  const decimal = objectPropertySlot(layout, "1.0", ctx);
  const largestSafe = objectPropertySlot(layout, "9007199254740991", ctx);

  expect(ctx.objectPropCounts[layout]).toBe(4);
  expect(ctx.objectPropValues[one]).toBe(1);
  expect(ctx.objectPropValues[leadingZero]).toBe(2);
  expect(ctx.objectPropValues[decimal]).toBe(3);
  expect(ctx.objectPropValues[largestSafe]).toBe(5);
  expect(readIntern("1", ctx)).toBe(-1);
  expect(readIntern("01", ctx)).toBeGreaterThanOrEqual(0);
  expect(readIntern("1.0", ctx)).toBeGreaterThanOrEqual(0);
  expect(readIntern("9007199254740991", ctx)).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("bracket access resolves numeric keys without interning their decimal spelling", () => {
  const ctx = compile(
    'let state = { 16: 31 }; let byNumber = state[16]; let byString = state["16"];',
  );

  expect(readIntern("16", ctx)).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("object shorthand properties are lowered as runtime values", () => {
  const ast = parse("let value = 7; let state = { value };");
  expect(Array.from(ast.kinds).slice(0, ast.nodeCount))
    .toContain(SyntaxKind.ShorthandPropertyAssignment);

  const ctx = compile("let value = 7; let state = { value };");
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(slot).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("object spreads preserve shorthand values and normalize equivalent keys", () => {
  const ctx = compile(
    'let value = 7; let state = { ...{ "value": 1 }, value };',
  );
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "value", ctx);

  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_NUMBER);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("shorthand values preserve primitive and nested object metadata", () => {
  const ctx = compile(
    'let count = 7; let label = "ready"; let enabled = true; ' +
    'let nested = { value: 9 }; let state = { count, label, enabled, nested }; ' +
    'const countType = typeof state.count; const labelType = typeof state.label; ' +
    'const enabledType = typeof state.enabled; const nestedValue = state.nested.value;',
  );
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const countSlot = objectPropertySlot(layout, "count", ctx);
  const labelSlot = objectPropertySlot(layout, "label", ctx);
  const enabledSlot = objectPropertySlot(layout, "enabled", ctx);
  const nestedSlot = objectPropertySlot(layout, "nested", ctx);

  expect(ctx.objectPropValueTypes[countSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(ctx.objectPropValueTypes[enabledSlot]).toBe(PROP_BOOLEAN);
  expect(ctx.objectPropValueTypes[nestedSlot]).toBe(PROP_OBJECT);
  expect(ctx.objectPropObjectIds[nestedSlot]).toBe(ctx.objectLayouts[readIntern("nested", ctx)]);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("shorthand nullish metadata is invalidated after reassignment", () => {
  const ctx = compile(
    "let absent = undefined; let nullable = null; " +
    "let before = { absent, nullable }; " +
    "absent = 42; nullable = {}; let after = { absent, nullable };",
  );
  const beforeLayout = ctx.objectLayouts[readIntern("before", ctx)];
  const afterLayout = ctx.objectLayouts[readIntern("after", ctx)];
  const beforeAbsent = objectPropertySlot(beforeLayout, "absent", ctx);
  const beforeNullable = objectPropertySlot(beforeLayout, "nullable", ctx);
  const afterAbsent = objectPropertySlot(afterLayout, "absent", ctx);
  const afterNullable = objectPropertySlot(afterLayout, "nullable", ctx);

  expect(ctx.objectPropValueTypes[beforeAbsent]).toBe(PROP_UNDEFINED);
  expect(ctx.objectPropValueTypes[beforeNullable]).toBe(PROP_OBJECT);
  expect(ctx.objectPropValueTypes[afterAbsent]).toBe(PROP_NUMBER);
  // The assignment invalidates the prior null tag; the new object has no
  // registered property layout yet, so its slot remains conservatively unknown.
  expect(ctx.objectPropValueTypes[afterNullable]).toBe(PROP_UNKNOWN);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("uninitialized bindings retain undefined metadata in shorthand properties", () => {
  const ctx = compile("let absent; let state = { absent }; const kind = typeof absent;");
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "absent", ctx);

  expect(ctx.undefinedVars[readIntern("absent", ctx)]).toBe(1);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_UNDEFINED);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("shorthand null and undefined values retain their JavaScript typeof metadata", () => {
  const ctx = compile(
    "let absent = undefined; let nullable = null; " +
    "let state = { absent, nullable }; " +
    "const absentType = typeof state.absent; const nullableType = typeof state.nullable;",
  );
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const absentSlot = objectPropertySlot(layout, "absent", ctx);
  const nullableSlot = objectPropertySlot(layout, "nullable", ctx);

  expect(ctx.objectPropValueTypes[absentSlot]).toBe(PROP_UNDEFINED);
  expect(ctx.objectPropValueTypes[nullableSlot]).toBe(PROP_OBJECT);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("decimal object property keys normalize redundant fractional zeroes", () => {
  const ctx = compile("let state = { 1.50: 7, 1.5: 9 };");
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const slot = objectPropertySlot(layout, "1.5", ctx);

  expect(ctx.objectPropCounts[layout]).toBe(1);
  expect(ctx.objectPropValues[slot]).toBe(9);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("object literal lowering preserves the sign of zero in property metadata", () => {
  const ctx = compile("let state = { negative: -0, positive: +0 };");
  const layout = ctx.objectLayouts[readIntern("state", ctx)];
  const negative = objectPropertySlot(layout, "negative", ctx);
  const positive = objectPropertySlot(layout, "positive", ctx);

  expect(ctx.objectPropValueTypes[negative]).toBe(PROP_FLOAT);
  expect(Object.is(ctx.objectPropValues[negative], -0)).toBe(true);
  expect(ctx.objectPropValueTypes[positive]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[positive]).toBe(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("numeric object keys do not enter the identifier intern table", () => {
  const ctx = compile("let state = { 16: 31 };");

  expect(readIntern("16", ctx)).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("numeric bracket reads keep canonical integer keys out of the intern table", () => {
  const ctx = compile("let state = { 16: 31 }; let value = state[16];");

  expect(readIntern("16", ctx)).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("string bracket reads normalize canonical integer keys without interning them", () => {
  const ctx = compile('let state = { 16: 31 }; let value = state["16"];');

  expect(readIntern("16", ctx)).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("numeric element-access keys normalize to tagged integer keys", () => {
  const ast = parse("state[16];");
  const access = ast.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  const object = ast.firstChildren[access];
  const argument = ast.nextSiblings[object];
  const key = staticElementPropertyKey(ast, argument, createContext());

  expect(key).toBe("16");
  expect(objectPropertyIntegerKey(key!)).toBe(-17);
});

test("string element-access keys normalize to tagged integer keys", () => {
  const ast = parse('state["16"];');
  const access = ast.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  const object = ast.firstChildren[access];
  const argument = ast.nextSiblings[object];
  const key = staticElementPropertyKey(ast, argument, createContext());

  expect(key).toBe("16");
  expect(objectPropertyIntegerKey(key!)).toBe(-17);
});
