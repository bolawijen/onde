import { expect, test } from "bun:test";
import { createContext, generate } from "../../node_modules/codegen";
import { expr as evaluateExpression } from "../../node_modules/codegen/eval";
import * as ts from "../../lib/typescript.js";
import { loadModules } from "../../node_modules/compiler/plugin";
import { modules as globalModules } from "../../node_modules/global/index";
import { readIntern } from "../../node_modules/codegen/name";
import { floatTableValue } from "../../node_modules/codegen/arith";
import { tableTypeof } from "../../node_modules/codegen/call-types";
import { PROP_FLOAT, PROP_STRING } from "../../node_modules/codegen/tables";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

type Context = ReturnType<typeof createContext>;

function createGlobalContext(): Context {
  const ctx = createContext();
  ctx.modules = loadModules(globalModules);
  return ctx;
}

function compile(source: string): Context {
  const ctx = createGlobalContext();
  generate(parse(source), ctx);
  return ctx;
}

function containsBytes(bytes: Uint8Array, sequence: number[]): boolean {
  for (let start = 0; start <= bytes.length - sequence.length; start++) {
    let matches = true;
    for (let offset = 0; offset < sequence.length; offset++)
      if (bytes[start + offset] !== sequence[offset]) { matches = false; break; }
    if (matches) return true;
  }
  return false;
}

function containsFloatOperation(ctx: Context, opcode: number): boolean {
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  for (let index = 0; index <= bytes.length - 4; index++) {
    if (bytes[index] === 0xf2 && bytes[index + 1] === 0x40 &&
        bytes[index + 2] === 0x0f && bytes[index + 3] === opcode)
      return true;
  }
  return false;
}

test("native float binary arithmetic uses SSE2 for mixed integer and float operands", () => {
  const cases: Array<[string, number]> = [
    ["1.5 + 2", 0x58],
    ["1.5 - 2", 0x5c],
    ["1.5 * 2", 0x59],
    ["1.5 / 2", 0x5e],
    ["1 / 2", 0x5e],
  ];

  for (const [expression, opcode] of cases) {
    const ctx = compile(`let result = ${expression};`);
    expect(Array.from(ctx.warnings), expression).toEqual([]);
    expect(containsFloatOperation(ctx, opcode), expression).toBe(true);
    expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
  }
});

test("native float expression lowering handles aliases and nested operations", () => {
  const ctx = compile(
    "let source = 1.25; " +
    "let alias = source; " +
    "let result = (alias + 2) * 3;",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("alias", ctx)]).toBe(1);
  expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
  expect(containsFloatOperation(ctx, 0x58)).toBe(true);
  expect(containsFloatOperation(ctx, 0x59)).toBe(true);
});

test("native float compound assignments use SSE2 and retain float metadata", () => {
  const cases: Array<[string, number]> = [
    ["+=", 0x58],
    ["-=", 0x5c],
    ["*=", 0x59],
    ["/=", 0x5e],
  ];

  for (const [operator, opcode] of cases) {
    const ctx = compile(`let value = 1.5; value ${operator} 2;`);
    expect(Array.from(ctx.warnings), operator).toEqual([]);
    expect(ctx.floatVars[readIntern("value", ctx)]).toBe(1);
    expect(containsFloatOperation(ctx, opcode), operator).toBe(true);
  }
});

test("native integer bindings promote to float for compound float assignment", () => {
  const ctx = compile("let value = 2; value += 1.5;");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("value", ctx)]).toBe(1);
  expect(containsFloatOperation(ctx, 0x58)).toBe(true);
});

test("native unary minus preserves the IEEE-754 float representation", () => {
  const ctx = compile("let source = 1.5; let result = -source;");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
  expect(containsFloatOperation(ctx, 0x58)).toBe(false);
  expect(containsBytes(ctx.instructs.buffer.subarray(0, ctx.instructs.length), [0x0f, 0xba])).toBe(true);
});

test("native float modulo is rejected before integer lowering", () => {
  const baseline = compile("let value = 1.5;");
  const unsupported = compile("let value = 1.5; let result = value % 2;");

  expect(Array.from(unsupported.warnings).length).toBeGreaterThan(0);
  expect(unsupported.instructs).toEqual(baseline.instructs);
});

test("native float prefix and postfix updates use SSE2 while preserving expression values", () => {
  const ctx = compile(
    "let value = 1.5; " +
    "let previous = value++; " +
    "let current = ++value; " +
    "let beforeDecrement = value--; " +
    "let afterDecrement = --value;",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  for (const name of ["value", "previous", "current", "beforeDecrement", "afterDecrement"])
    expect(ctx.floatVars[readIntern(name, ctx)], name).toBe(1);
  expect(containsFloatOperation(ctx, 0x58)).toBe(true); // ADDSD for ++.
  expect(containsFloatOperation(ctx, 0x5c)).toBe(true); // SUBSD for --.
});

test("native float comparisons use ordered IEEE-754 SSE2 semantics", () => {
  const operators = ["<", "<=", ">", ">=", "==", "===", "!=", "!=="];
  for (const operator of operators) {
    const ctx = compile(
      `let left = 1.5; let right = 2; let result = left ${operator} right;`,
    );
    const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
    expect(Array.from(ctx.warnings), operator).toEqual([]);
    expect(containsBytes(bytes, [0x66, 0x40, 0x0f, 0x2e]), operator).toBe(true);
  }
});

test("native float comparisons separate unordered NaN from ordered comparisons", () => {
  const source = "let value = 1.5; let result = value == NaN; let notEqual = value != NaN;";
  const ctx = compile(source);
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(containsBytes(bytes, [0x0f, 0x8a])).toBe(true); // JP handles unordered comparisons.
  expect(containsBytes(bytes, [0x0f, 0x85])).toBe(true); // JNE handles ordered inequality.
});

test("native float truthiness handles runtime values, NaN, and both signed zeros", () => {
  const cases = [
    "let value = 1.5; if (value) value = 3;",
    "let value = 1.5; value = -0; if (value) value = 3;",
    "let value = Math.max(0 / 0, 1); if (value) value = 3;",
  ];

  for (const source of cases) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings), source).toEqual([]);
    expect(containsBytes(ctx.instructs.buffer.subarray(0, ctx.instructs.length), [0x66, 0x40, 0x0f, 0x2e]), source).toBe(true);
  }
});

test("native statically known float literal truthiness still folds", () => {
  const ctx = compile("if (1.5) { let result = 1; }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("native Math.max accepts only known integer or float argument representations", () => {
  const ctx = compile("let result = Math.max(1.5, 2, 3.25);");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(containsFloatOperation(ctx, 0x5f)).toBe(true);
  expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
});

test("native Math.max accepts integer function calls with an explicit number return type", () => {
  const ctx = compile(
    "function getValue(): number { return 2; } " +
    "let result = Math.max(1.5, getValue());",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
});

test("native Math.max rejects arguments with unknown numeric representation atomically", () => {
  const source = "function getValue() { return 2; } let source = 1.5;";
  const baseline = compile(source);
  const unsupported = compile(source + " let result = Math.max(source, getValue());");

  expect(Array.from(unsupported.warnings).length).toBeGreaterThan(0);
  expect(unsupported.instructs).toEqual(baseline.instructs);
});

test("native float expressions lower known float-returning function calls with aligned stack", () => {
  const ctx = compile(
    "function getFloat() { return 2.5; } " +
    "let result = 1.5 + getFloat();",
  );
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
  expect(containsFloatOperation(ctx, 0x58)).toBe(true);
  expect(containsBytes(bytes, [0x50, 0x48, 0x83, 0xec, 0x08])).toBe(true);
  expect(containsBytes(bytes, [0xe8])).toBe(true);
});

test("native Math.max compares arguments after nested float-returning calls", () => {
  const ctx = compile(
    "function getFloat() { return 4.5; } " +
    "let result = Math.max(1.5, getFloat(), 3.25);",
  );
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("result", ctx)]).toBe(1);
  expect(containsFloatOperation(ctx, 0x5f)).toBe(true);
  expect(containsBytes(bytes, [0xe8])).toBe(true);
});

test("native Math.max calls retain the JavaScript number typeof result", () => {
  const table = parse(
    "const value = Math.max(1.5, 2); const kind = typeof Math.max(3, 4.5);",
  );
  const ctx = createGlobalContext();
  generate(table, ctx);
  const calls: number[] = [];
  for (let index = 0; index < table.nodeCount; index++)
    if (table.kinds[index] === SyntaxKind.CallExpression) calls.push(index);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(calls.length).toBe(2);
  expect(calls.map(index => tableTypeof(table, index, ctx))).toEqual(["number", "number"]);
});


test("TypeScript AST Math.max resolves through the global API registry", () => {
  const source = ts.createSourceFile(
    "math.ts", "Math.max(...[-1.5, 2.25]);", ts.ScriptTarget.Latest, true, ts.ScriptKind.TS,
  );
  const statement = source.statements[0];
  if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression))
    throw new Error("expected a Math.max call expression");

  const ctx = createGlobalContext();
  expect(evaluateExpression(0, statement.expression, ctx)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(containsFloatOperation(ctx, 0x5f)).toBe(true);

  const invalidSource = ts.createSourceFile(
    "invalid-math.ts", 'Math.max("not a number", 2);', ts.ScriptTarget.Latest, true, ts.ScriptKind.TS,
  );
  const invalidStatement = invalidSource.statements[0];
  if (!ts.isExpressionStatement(invalidStatement) || !ts.isCallExpression(invalidStatement.expression))
    throw new Error("expected an invalid Math.max call expression");
  const invalidContext = createGlobalContext();
  expect(evaluateExpression(0, invalidStatement.expression, invalidContext)).toBe(false);
  expect(invalidContext.instructs.length).toBe(0);
  expect(Array.from(invalidContext.warnings).some(warning =>
    warning.includes("Math.max arguments must be numeric expressions"),
  )).toBe(true);
});

test("native float expression rollback removes partial nested-call relocations", () => {
  const table = parse("const result = 1.5 + 2;");
  const expression = table.kinds.findIndex(kind => kind === SyntaxKind.BinaryExpression);
  const ctx = createContext();
  ctx.instructs.push(0xcc);
  ctx.callFuncs.push(7);
  ctx.callOperands.push(11);

  const lowered = floatTableValue(0, table, expression, ctx, (_dest, _table, context) => {
    context.instructs.push(0xe8, 0, 0, 0, 0);
    context.callFuncs.push(9);
    context.callOperands.push(13);
    return false;
  });

  expect(lowered).toBe(false);
  expect(Array.from(ctx.instructs.buffer.subarray(0, ctx.instructs.length))).toEqual([0xcc]);
  expect(ctx.callFuncs).toEqual([7]);
  expect(ctx.callOperands).toEqual([11]);
});

test("native float logical values use IEEE-754 truthiness and preserve short-circuit values", () => {
  const ctx = compile(
    "let value = 1.5; " +
    "let fromAnd = value && 4; " +
    "let fromOr = value || 5;",
  );
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(bytes.filter(byte => byte === 0x2e).length).toBeGreaterThanOrEqual(2);
});

test("native negated float truthiness reuses the IEEE-754 condition result", () => {
  const ctx = compile("let value = 1.5; if (!value) value = 2;");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(containsBytes(ctx.instructs.buffer.subarray(0, ctx.instructs.length), [0x66, 0x40, 0x0f, 0x2e])).toBe(true);
});

test("native float comparison accepts known float-returning calls and Math.max values", () => {
  const cases = [
    "function getFloat() { return 2.5; } let result = 1.5 < getFloat();",
    "let result = Math.max(1.5, 2.25) >= 2;",
  ];

  for (const source of cases) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings), source).toEqual([]);
    expect(containsBytes(ctx.instructs.buffer.subarray(0, ctx.instructs.length), [0x66, 0x40, 0x0f, 0x2e]), source).toBe(true);
  }
});

test("native float conditionals preserve float64 representation on both branches", () => {
  const ctx = compile(
    "let flag = 1; flag = 0; " +
    "let chosen = flag ? 1.5 : 2.5; " +
    "if (chosen) chosen = 3.5;",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("chosen", ctx)]).toBe(1);
  expect(containsBytes(ctx.instructs.buffer.subarray(0, ctx.instructs.length), [0x66, 0x40, 0x0f, 0x2e])).toBe(true);
});

test("native float logical expressions retain float64 representation when both operands are floats", () => {
  const ctx = compile(
    "let left = 1.5; let right = 2.5; " +
    "let fromAnd = left && right; " +
    "let fromOr = left || right; " +
    "if (fromAnd) fromAnd = 3.5; " +
    "if (fromOr) fromOr = 4.5;",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.floatVars[readIntern("fromAnd", ctx)]).toBe(1);
  expect(ctx.floatVars[readIntern("fromOr", ctx)]).toBe(1);
  expect(containsBytes(ctx.instructs.buffer.subarray(0, ctx.instructs.length), [0x66, 0x40, 0x0f, 0x2e])).toBe(true);
});

test("native float object properties use SSE2 for prefix and postfix updates", () => {
  const ctx = compile(
    "let counter = { value: 1.5 }; " +
    "let previous = counter.value++; " +
    "let current = ++counter.value; " +
    "let beforeDecrement = counter.value--; " +
    "let afterDecrement = --counter.value;",
  );
  const nameId = readIntern("counter", ctx);
  const layout = ctx.objectLayouts[nameId];
  const slot = ctx.objectPropStarts[layout];

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);
  for (const name of ["previous", "current", "beforeDecrement", "afterDecrement"])
    expect(ctx.floatVars[readIntern(name, ctx)], name).toBe(1);
  expect(containsFloatOperation(ctx, 0x58)).toBe(true);
  expect(containsFloatOperation(ctx, 0x5c)).toBe(true);
});

test("native object float compound assignments use SSE2 and retain float slots", () => {
  const cases: Array<[string, string, number]> = [
    ["let counter = { value: 1.5 };", "counter.value += 1;", 0x58],
    ["let counter = { value: 1 };", "counter.value += 1.5;", 0x58],
    ["let counter = { value: 1.5 };", "counter.value -= 1;", 0x5c],
    ["let counter = { value: 1.5 };", "counter.value *= 2;", 0x59],
    ["let counter = { value: 1 };", "counter.value /= 4;", 0x5e],
  ];

  for (const [setup, assignment, opcode] of cases) {
    const ctx = compile(setup + assignment);
    const nameId = readIntern("counter", ctx);
    const layout = ctx.objectLayouts[nameId];
    const slot = ctx.objectPropStarts[layout];
    expect(Array.from(ctx.warnings), assignment).toEqual([]);
    expect(ctx.objectPropValueTypes[slot], assignment).toBe(PROP_FLOAT);
    expect(containsFloatOperation(ctx, opcode), assignment).toBe(true);
  }
});

test("native float property compounds preserve aligned nested RHS calls", () => {
  const ctx = compile(
    "function nextValue() { return 1.25; } " +
    "let counter = { value: 2 }; " +
    "counter.value += nextValue();",
  );
  const bytes = ctx.instructs.buffer.subarray(0, ctx.instructs.length);
  const nameId = readIntern("counter", ctx);
  const layout = ctx.objectLayouts[nameId];
  const slot = ctx.objectPropStarts[layout];

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.objectPropValueTypes[slot]).toBe(PROP_FLOAT);
  expect(containsFloatOperation(ctx, 0x58)).toBe(true);
  expect(containsBytes(bytes, [0x48, 0x83, 0xec, 0x08])).toBe(true);
  expect(containsBytes(bytes, [0xe8])).toBe(true);
});

test("native float property compounds keep unsupported and string paths guarded", () => {
  const unsupported = compile(
    "let counter = { value: 1.5 }; counter.value %= 2;",
  );
  const string = compile(
    "let record = { value: \"a\" }; record.value += \"b\";",
  );
  const stringName = readIntern("record", string);
  const stringLayout = string.objectLayouts[stringName];
  const stringSlot = string.objectPropStarts[stringLayout];

  expect(Array.from(unsupported.warnings).length).toBeGreaterThan(0);
  expect(Array.from(string.warnings)).toEqual([]);
  expect(string.objectPropValueTypes[stringSlot]).toBe(PROP_STRING);
});
