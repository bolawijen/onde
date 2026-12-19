import { expect, test } from "bun:test";
import { compile, parse } from "../harness";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";
import { objectPropertySlot, PROP_NUMBER, PROP_OBJECT, PROP_STRING } from "../../src/node_modules/compiler/tables";
import { readIntern } from "../../src/name";
import * as ts from "typescript";
import { objectAccess } from "../../src/node_modules/compiler/object";
import { isStringValue } from "../../src/node_modules/compiler/eval-predicates";

test("legacy property access resolves typed wrappers at every receiver depth", () => {
  const ctx = compile("const state = { nested: { value: 1 } };");
  const source = ts.createSourceFile(
    "property-access.ts",
    "(state.nested as any).value; ((state.nested as any)!).value; (state.nested!).value;",
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const expressions = source.statements.map((statement) =>
    (statement as ts.ExpressionStatement).expression,
  );

  expect(expressions.map((expression) => objectAccess(expression, ctx)?.offset))
    .toEqual([0, 0, 0]);
});

test("conditional object returns reuse the nested Bytes layout", () => {
  const ctx = compile("function createContext(flag) { return flag ? { bytes: new Bytes(8) } : { bytes: new Bytes(16) }; }");
  const layout = ctx.funcReturnLayouts[0];
  const slot = objectPropertySlot(layout, "bytes", ctx);
  const childLayout = ctx.objectPropObjectIds[slot];
  const childStart = ctx.objectPropStarts[childLayout];

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(layout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_OBJECT);
  expect(childLayout).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropStarts).toHaveLength(2);
  expect(ctx.objectPropCounts[childLayout]).toBe(2);
  expect(ctx.objectPropValueTypes[childStart]).toBe(PROP_OBJECT);
  expect(ctx.objectPropNames[childStart]).toBeGreaterThanOrEqual(0);
  expect(ctx.objectPropValueTypes[childStart + 1]).toBe(PROP_NUMBER);
});


test("compound numeric property assignment preserves the receiver property type", () => {
  const ctx = compile(`
    let state = { count: 4 };
    let delta = 3;
    state.count += delta;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("mixed logical operands are not classified as definitely string", () => {
  const source = `
    let flag = Bun.argv.length;
    flag && "!";
  `;
  const ctx = compile(source);
  const ast = parse(source);
  const logical = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.BinaryExpression &&
      ast.operatorKinds[index] === SyntaxKind.AmpersandAmpersandToken);

  expect(logical).toBeDefined();
  expect(isStringValue(ast, logical!, ctx)).toBe(false);
});


test("conditional string addition matches a statically known true branch", () => {
  const ctx = compile(`
    let state = { label: 4 };
    state.label += true ? "!" : 1;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
  const angleSlot = objectPropertySlot(layout, "angle", ctx);

  expect(ctx.objectPropValueTypes[angleSlot]).toBe(PROP_NUMBER);
  expect(ctx.objectPropValues[angleSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("object-returning parameter calls preserve nested argument layouts", async () => {
  const { parse } = await import("../harness");
  const { objectReturnLayout } = await import("../../src/node_modules/compiler/eval-object-layout");
  const { SyntaxKind } = await import("../../src/node_modules/parser/syntax");
  const source = `
    function identity(value) { return value; }
    const state = { nested: { value: 42 } };
    identity(state.nested).value;
  `;
  const ctx = compile(source);
  const ast = parse(source);
  const call = ast.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  const stateId = readIntern("state", ctx);
  const rootLayout = ctx.objectLayouts[stateId];
  const nestedSlot = objectPropertySlot(rootLayout, "nested", ctx);
  const nestedLayout = ctx.objectPropObjectIds[nestedSlot];

  expect(ctx.funcReturnParamIndices[0]).toBe(0);
  expect(nestedLayout).toBeGreaterThanOrEqual(0);
  expect(objectReturnLayout(ast, call, ctx)).toBe(nestedLayout);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("object return layouts propagate through a returned object's nested member", async () => {
  const { parse } = await import("../harness");
  const { objectValueLayout } = await import("../../src/node_modules/compiler/eval-object-layout");
  const { astText } = await import("../../src/node_modules/compiler/ast-text");
  const source = `
    function identity(value) { return value; }
    const holder = { child: { value: 30 } };
    identity(holder).child.value;
  `;
  const ctx = compile(source.split("identity(holder).child.value;")[0]);
  const ast = parse(source);
  const childAccess = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.PropertyAccessExpression &&
      astText(ast, ast.nextSiblings[ast.firstChildren[index]]) === "child");
  expect(childAccess).toBeDefined();
  expect(objectValueLayout(ast, childAccess!, ctx)).toBeGreaterThanOrEqual(0);
});


test("wrapped callees preserve object return parameter layouts", async () => {
  const { parse } = await import("../harness");
  const { objectReturnLayout } = await import("../../src/node_modules/compiler/eval-object-layout");
  const declarations = `
    function identity(value) { return value; }
    const holder = { child: { value: 30 } };
  `;
  const source = `${declarations}
    identity(holder);
    (identity)(holder);
    ((identity))(holder);
    (identity as any)(holder);
    (identity!)(holder);
  `;
  const ctx = compile(declarations);
  const ast = parse(source);
  const calls = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .filter((index) => ast.kinds[index] === SyntaxKind.CallExpression);
  const holderId = readIntern("holder", ctx);
  const expectedLayout = ctx.objectLayouts[holderId];

  expect(calls).toHaveLength(5);
  expect(calls.map((call) => objectReturnLayout(ast, call, ctx)))
    .toEqual(Array(5).fill(expectedLayout));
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
  const layout = ctx.objectLayouts[stateId];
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

test("optional property results never inherit a definite nested object layout", async () => {
  const { parse } = await import("../harness");
  const { objectValueLayout } = await import("../../src/node_modules/compiler/eval-object-layout");
  const declarations = `
    function identity(value) { return value; }
    const state = { nested: { value: 1 } };
  `;
  const source = `${declarations}
    identity(state?.nested).value;
  `;
  // Compile only declarations: the optional access is inspected directly
  // through the packed AST below, not sent through the still-failing expression
  // lowering path as part of this layout-inference unit test.
  const ctx = compile(declarations);
  const ast = parse(source);
  const optionalAccess = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.PropertyAccessExpression &&
      ast.operatorKinds[index] === SyntaxKind.QuestionDotToken);
  expect(optionalAccess).toBeDefined();
  expect(objectValueLayout(ast, optionalAccess!, ctx)).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("optional property chains are not lowered as unconditional object loads", async () => {
  const { parse } = await import("../harness");
  const { tableObjectAccess } = await import("../../src/node_modules/compiler/eval-property-access");
  const { SyntaxKind } = await import("../../src/node_modules/parser/syntax");
  const { AST_FLAG_OPTIONAL_ACCESS } = await import("../../src/node_modules/parser/ast");
  const source = "const state = { nested: { value: 1 } }; state?.nested.value;";
  const ctx = compile(source);
  const ast = parse(source);
  const accesses = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .filter((index) => ast.kinds[index] === SyntaxKind.PropertyAccessExpression);

  const optional = accesses.find((index) => ast.operatorKinds[index] === SyntaxKind.QuestionDotToken);
  expect(optional).toBeDefined();
  expect(ast.flags[optional!] & AST_FLAG_OPTIONAL_ACCESS).not.toBe(0);
  expect(accesses.map((index) => tableObjectAccess(ast, index, ctx))).toEqual(
    accesses.map(() => undefined),
  );
});


test("optional property access bypasses neither Bytes nor legacy fast paths", async () => {
  const { parse } = await import("../harness");
  const { tablePropertyAccess, expressionPropertyAccess } = await import("../../src/node_modules/compiler/eval-property-access");
  const source = "const data = new Bytes(4); data?.length;";
  const ctx = compile(source);
  const ast = parse(source);
  const tableAccess = Array.from({ length: ast.nodeCount }, (_, index) => index)
    .find((index) => ast.kinds[index] === SyntaxKind.PropertyAccessExpression &&
      ast.operatorKinds[index] === SyntaxKind.QuestionDotToken);
  const tsSource = ts.createSourceFile("optional-property.ts", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const expression = (tsSource.statements[1] as ts.ExpressionStatement).expression as ts.PropertyAccessExpression;

  expect(tableAccess).toBeDefined();
  expect(tablePropertyAccess(0, ast, tableAccess!, ctx, () => false)).toBe(false);
  expect(expressionPropertyAccess(0, expression, ctx)).toBe(false);
});


test("string identifier addition widens a numeric property to string", () => {
  const ctx = compile(`
    let state = { label: 4 };
    let suffix = Bun.argv[2];
    state.label += suffix;
  `);

  const stateId = readIntern("state", ctx);
  const layout = ctx.objectLayouts[stateId];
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
  const layout = ctx.objectLayouts[stateId];
  const labelSlot = objectPropertySlot(layout, "label", ctx);

  expect(ctx.objectPropValueTypes[labelSlot]).toBe(PROP_STRING);
  expect(ctx.objectPropValues[labelSlot]).toBeUndefined();
  expect(Array.from(ctx.warnings)).toEqual([]);
});
