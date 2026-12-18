import { test, expect } from "bun:test";
import * as ts from "typescript";
import { compile, parse } from "../harness";
import { Bytes } from "../../src/bytes";
import { bufferLength, bufferSize, getBuffer, numericLiteral } from "../../src/tables";
import { SyntaxKind } from "../../src/parser/syntax";
import { AST_FLAG_OPTIONAL_ACCESS } from "../../src/parser/ast";
import { bufferLoad, bufferStore } from "../../src/codegen/array";
import { assignTableElement } from "../../src/codegen/eval-buffer-assignment";
import { sourceCall } from "../../src/codegen/calls";
import { expr } from "../../src/codegen/eval";
import { elementIndexConstant, expressionElementAccess } from "../../src/codegen/eval-element-access";
import { assignElementExpression } from "../../src/codegen/eval-element-assignment";

function findBytes(bytes: { length: number; load?: (index: number) => number; getUint8?: (index: number) => number }, pattern: number[], start = 0): number {
  for (let i = start; i <= bytes.length - pattern.length; i++) {
    let found = true;
    for (let j = 0; j < pattern.length; j++) {
      const val = bytes.getUint8 ? bytes.getUint8(i + j) : bytes.load!(i + j);
      if (val !== pattern[j]) { found = false; break; }
    }
    if (found) return i;
  }
  return -1;
}

function hasScaledArrayLoad(bytes: { length: number; load?: (index: number) => number; getUint8?: (index: number) => number }): boolean {
  const at = (index: number) => bytes.getUint8 ? bytes.getUint8(index) : bytes.load!(index);
  for (let i = 1; i + 2 < bytes.length; i++) {
    const rex = at(i - 1);
    if ((rex & 0xf8) !== 0x48 || at(i) !== 0x8b) continue;
    const modrm = at(i + 1);
    if ((modrm & 0x07) !== 0x04) continue;
    const sib = at(i + 2);
    if ((sib >>> 6) === 3) return true;
  }
  return false;
}

test("numeric literals: lowers positive and negative numeric separators", () => {
  const ctx = compile(`let positive = 9_000; let negative = -9_000;`);
  expect(findBytes(ctx.instructs, [0x28, 0x23, 0, 0])).toBeGreaterThanOrEqual(0);
  expect(findBytes(ctx.instructs, [0xd8, 0xdc, 0xff, 0xff])).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("array literal: allocates eight bytes per element", () => {
  const ctx = compile(`let values = [7, 12];`);
  const id = getBuffer("values", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(bufferSize(id, ctx)).toBe(8);
  expect(bufferLength(id, ctx)).toBe(2);
});

test("nested array literals allocate multidimensional runtime arrays", () => {
  const ctx = compile(
    `let matrix = [[1, 2], [3, 4]]; ` +
    `let cube = [[[1, 2], [3, 4]], [[5, 6], [7, 8]]]; ` +
    `let cell = cube[1][0][1];`,
  );
  const matrixId = getBuffer("matrix", ctx);
  const cubeId = getBuffer("cube", ctx);
  expect(matrixId).toBeGreaterThanOrEqual(0);
  expect(cubeId).toBeGreaterThanOrEqual(0);
  expect(bufferLength(matrixId, ctx)).toBe(2);
  expect(bufferLength(cubeId, ctx)).toBe(2);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("runtime arrays support push, pop, and dynamic length", () => {
  const ctx = compile(`let values = [7]; values.push(12); let size = values.length; let last = values.pop();`);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table arrays lower push, pop, and dynamic length", () => {
  const ctx = compile(`let values = [7];`);
  const calls = parse(`values.push(12); values.pop();`);
  for (let node = 0; node < calls.nodeCount; node++) {
    if (calls.kinds[node] === SyntaxKind.CallExpression)
      expect(expr(0, calls, ctx, node)).toBe(true);
  }
  const property = parse(`values.length;`);
  const access = property.kinds.findIndex((kind) => kind === SyntaxKind.PropertyAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  expect(expr(0, property, ctx, access)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("array read: fixed index emits a 64-bit load", () => {
  const ctx = compile(`let values = [7, 12]; let first = values[0];`);
  expect(findBytes(ctx.instructs, [0x4d, 0x8b, 0x28])).toBeGreaterThanOrEqual(0);
});

test("array write: fixed index emits a 64-bit immediate store", () => {
  const ctx = compile(`let values = [1, 2]; values[1] = 9;`);
  expect(findBytes(ctx.instructs, [0x49, 0xc7, 0x40, 0x08, 0x09, 0, 0, 0])).toBeGreaterThanOrEqual(0);
});

test("array indexed access: variable index uses the scaled slot address", () => {
  const ctx = compile(`let values = [3, 4, 5]; let index = 1; let selected = values[index];`);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
});

test("array indexed access: computed index lowers to a scaled slot address", () => {
  const ctx = compile(`let values = [3, 4, 5]; let index = 1; let selected = values[index + 1];`);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings).some((warning) => warning.includes("ElementAccessExpression"))).toBe(false);
});

test("array length: retains the literal element count", () => {
  const ctx = compile(`let values = [10, 20, 30]; let len = values.length;`);
  const id = getBuffer("values", ctx);
  expect(bufferLength(id, ctx)).toBe(3);
});

test("array literal numeric folding: parses separators in negative literals", () => {
  const source = ts.createSourceFile("array.ts", "[-9_000];", ts.ScriptTarget.Latest, true);
  const array = (source.statements[0] as ts.ExpressionStatement).expression as ts.ArrayLiteralExpression;
  expect(numericLiteral(array.elements[0])).toBe(-9_000);
});

test("array initialization: variable values are stored in element slots", () => {
  const ctx = compile(`let value = 6; let values = [value, 2];`);
  expect(findBytes(ctx.instructs, [0x49, 0x89])).toBeGreaterThanOrEqual(0);
});

test("array initialization: 64-bit data value is emitted without narrowing", () => {
  const ctx = compile(`let values = [4294967296];`);
  expect(findBytes(ctx.instructs, [0x48, 0xb8, 0, 0, 0, 0, 1, 0, 0, 0])).toBeGreaterThanOrEqual(0);
  expect(findBytes(ctx.instructs, [0x49, 0x89, 0x04, 0x24])).toBeGreaterThanOrEqual(0);
});

test("array initialization: string constants are emitted into the intern pool", () => {
  const ctx = compile(`let values = ["alpha", "alpha", "beta"];`);
  const alpha = [97, 108, 112, 104, 97, 0];
  const firstAlpha = findBytes(ctx.internPool, alpha);
  expect(firstAlpha).toBeGreaterThanOrEqual(0);
  expect(findBytes(ctx.internPool, [98, 101, 116, 97, 0])).toBeGreaterThanOrEqual(0);
  expect(findBytes(ctx.internPool, alpha, firstAlpha + 1)).toBe(-1);
});


test("array indexed write: computed index and value use the scaled slot address", () => {
  const ctx = compile(`let values = [3, 4, 5]; let index = 1; values[index + 1] = index + 2;`);
  expect(findBytes(ctx.instructs, [0x4b, 0x89])).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings).some((warning) => warning.includes("ElementAccessExpression"))).toBe(false);
});
test("array indexed write: unresolved identifier index does not lower the value", () => {
  const ctx = compile(`let values = [1];`);
  const unresolvedIndex = { kind: SyntaxKind.Identifier, escapedText: "missing" } as any;
  const value = { kind: SyntaxKind.ParenthesizedExpression } as any;
  let evaluated = false;
  const before = ctx.instructs.length;

  expect(bufferStore("values", unresolvedIndex, value, 8, ctx, () => {
    evaluated = true;
    return true;
  })).toBe(false);
  expect(evaluated).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("array indexed write: unsupported index does not lower the value", () => {
  const ctx = compile(`let values = [1];`);
  const unsupportedIndex = { kind: SyntaxKind.ParenthesizedExpression } as any;
  const unsupportedValue = { kind: SyntaxKind.ParenthesizedExpression } as any;
  let evaluated = false;
  const before = ctx.instructs.length;

  expect(bufferStore("values", unsupportedIndex, unsupportedValue, 8, ctx, () => {
    evaluated = true;
    return true;
  })).toBe(false);
  expect(evaluated).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});


test("source-table array assignment: rejects runtime modulo divisors before evaluating operands", () => {
  const ctx = compile(`let values = [1, 2]; let index = 1; let divisor = 2; let value = 9;`);
  const table = parse(`values[index % divisor] = value;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  let evaluated = false;
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx, () => {
    evaluated = true;
    return true;
  })).toBe(false);
  expect(evaluated).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("array indexed assignment: evaluates the index before the assigned value", () => {
  const ctx = compile(`let values = [1, 2]; let index = 0; let value = 9;`);
  const table = parse(`values[index] = value;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const order: number[] = [];

  expect(assignTableElement(table, left, right, ctx, (_dest, _table, _ctx, index) => {
    order.push(index);
    return true;
  })).toBe(true);
  expect(order).toEqual([table.nextSiblings[table.firstChildren[left]], right]);
});


test("source AST Math.max: lowers arithmetic argument expressions", () => {
  const ctx = compile(`let left = 3; let right = 4;`);
  const table = parse(`Math.max(left + 2, right * 3);`);
  const call = table.kinds.findIndex((kind) => kind === SyntaxKind.CallExpression);
  expect(call).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(sourceCall(0, table, call, ctx, false,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(findBytes(ctx.instructs, [0xf2, 0x48, 0x0f, 0x2a, 0xc0])).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("ElementAccessExpression: lowers computed TypeScript array indexes", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 1;`);
  const source = ts.createSourceFile("index.ts", "values[(index + 1) * 2];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: uses a direct displacement for a literal index", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[1];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  const emitted = new Bytes(ctx.instructs.buffer.slice(before, ctx.instructs.length));
  expect(findBytes(emitted, [0x49, 0x8b, 0x40, 0x08])).toBeGreaterThanOrEqual(0);
  expect(findBytes(emitted, [0x41, 0xba, 1, 0, 0, 0])).toBe(-1);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("ElementAccessExpression: folds constant binary indexes into fixed displacements", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[1 + 2 * 2];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  const emitted = new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length));
  expect(findBytes(emitted, [0x49, 0x8b, 0x40, 0x28])).toBeGreaterThanOrEqual(0);
  expect(hasScaledArrayLoad(emitted)).toBe(false);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds bitwise constant indexes into fixed displacements", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[(~(-4) & 7) | 0];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  const emitted = new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length));
  expect(findBytes(emitted, [0x49, 0x8b, 0x40, 0x18])).toBeGreaterThanOrEqual(0);
  expect(hasScaledArrayLoad(emitted)).toBe(false);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds exact constant division indexes into fixed displacements", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[12 / 3];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(findBytes(new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length)), [0x49, 0x8b, 0x40, 0x20])).toBeGreaterThanOrEqual(0);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(false);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: folds exact constant division indexes into fixed displacements", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const table = parse(`values[12 / 3];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  expect(findBytes(new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length)), [0x49, 0x8b, 0x40, 0x20])).toBeGreaterThanOrEqual(0);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(false);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds constant modulo indexes into fixed displacements", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[(17 % 5) + 1];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  const emitted = new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length));
  expect(findBytes(emitted, [0x49, 0x8b, 0x40, 0x18])).toBeGreaterThanOrEqual(0);
  expect(hasScaledArrayLoad(emitted)).toBe(false);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds JavaScript shift indexes with 32-bit semantics", () => {
  const ctx = compile(`let values = [3, 4, 5, 6, 7];`);
  const source = ts.createSourceFile(
    "index.ts",
    "values[(1 << 3) >> 1]; values[32 >>> 3]; values[-1 >>> 30];",
    ts.ScriptTarget.Latest,
    true,
  );
  const expectedDisplacements = [0x20, 0x20, 0x18];

  for (let i = 0; i < source.statements.length; i++) {
    const statement = source.statements[i] as ts.ExpressionStatement;
    const before = ctx.instructs.length;
    expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
    const emitted = new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length));
    expect(findBytes(emitted, [0x49, 0x8b, 0x40, expectedDisplacements[i]])).toBeGreaterThanOrEqual(0);
    expect(hasScaledArrayLoad(emitted)).toBe(false);
  }
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: folds JavaScript shift indexes with 32-bit semantics", () => {
  const ctx = compile(`let values = [3, 4, 5, 6, 7];`);
  const expressions = ["values[(1 << 3) >> 1];", "values[32 >>> 3];", "values[-1 >>> 30];"];
  const expectedDisplacements = [0x20, 0x20, 0x18];

  for (let i = 0; i < expressions.length; i++) {
    const table = parse(expressions[i]);
    const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
    expect(access).toBeGreaterThanOrEqual(0);
    const before = ctx.instructs.length;
    expect(expr(0, table, ctx, access)).toBe(true);
    const emitted = new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length));
    expect(findBytes(emitted, [0x49, 0x8b, 0x40, expectedDisplacements[i]])).toBeGreaterThanOrEqual(0);
    expect(hasScaledArrayLoad(emitted)).toBe(false);
  }
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: lowers binary indexes with numeric separators", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 1;`);
  const source = ts.createSourceFile("index.ts", "values[index + 1_0];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: lowers binary indexes with numeric separators", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 1;`);
  const table = parse("values[index + 1_0];");
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: accepts numeric separators in TypeScript AST literal indexes", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[1_0];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: rejects optional access before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5]; let index = 1;`);
  const source = ts.createSourceFile("index.ts", "values?.[index];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("ElementAccessExpression: rejects unsupported index before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5]; let index = 1;`);
  const source = ts.createSourceFile("index.ts", "values[index ** 2];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});


test("ElementAccessExpression assignment: accepts numeric separators in indexes and values", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[1_0] = 9_000;", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(assignElementExpression(statement.expression as ts.BinaryExpression, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression assignment: lowers computed indexes before the value", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 1;`);
  const source = ts.createSourceFile("index.ts", "values[(index + 1) * 2] = index + 2;", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(assignElementExpression(statement.expression as ts.BinaryExpression, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(findBytes(ctx.instructs, [0x4b, 0x89])).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("ElementAccessExpression: lowers modulo by a folded constant divisor", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[index % (1 + 1)];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: lowers modulo by a folded constant divisor", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const table = parse(`values[index % (1 + 1)];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  expect(expr(0, table, ctx, access)).toBe(true);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: rejects modulo by a runtime divisor before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7; let divisor = 2;`);
  const source = ts.createSourceFile("index.ts", "values[index % divisor];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;
  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: rejects modulo by a runtime divisor before loading the base", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7; let divisor = 2;`);
  const table = parse(`values[index % divisor];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;
  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([`expression ElementAccessExpression cannot be lowered`]);
});

test("ElementAccessExpression: rejects modulo by negative one before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[index % (-1)];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: rejects modulo by negative one before loading the base", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const table = parse(`values[index % (-1)];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([`expression ElementAccessExpression cannot be lowered`]);
});

test("ElementAccessExpression: rejects modulo by a constant zero before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[index % ( -0 )];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: rejects modulo by a zero numeric constant before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7; const zero = 0;`);
  const source = ts.createSourceFile("index.ts", "values[index % zero];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: rejects modulo by a zero numeric constant before loading the base", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7; const zero = 0;`);
  const table = parse(`values[index % zero];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([`expression ElementAccessExpression cannot be lowered`]);
});

test("source-table ElementAccessExpression: rejects modulo by a constant zero before loading the base", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const table = parse(`values[index % (-0)];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([`expression ElementAccessExpression cannot be lowered`]);
});

test("ElementAccessExpression: rejects fractional division indexes before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[3 / 2];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression assignment: rejects fractional division indexes before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[3 / 2] = 9;", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(assignElementExpression(statement.expression as ts.BinaryExpression, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: lowers bitwise computed TypeScript AST indexes", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[(index & 3) ^ 1];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("ElementAccessExpression assignment: lowers bitwise indexes through the shared index path", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[(index | 1) & 3] = 9;", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  expect(assignElementExpression(statement.expression as ts.BinaryExpression, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(true);
  expect(findBytes(ctx.instructs, [0x4b, 0x89])).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: lowers bitwise-not computed indexes", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[~index];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: emits the literal left operand before computed arithmetic", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[2 + index];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(
    findBytes(ctx.instructs, [0x41, 0xba, 2, 0, 0, 0], before) >= 0 ||
    findBytes(ctx.instructs, [0x41, 0xbb, 2, 0, 0, 0], before) >= 0 ||
    findBytes(ctx.instructs, [0x41, 0xb8, 2, 0, 0, 0], before) >= 0,
  ).toBe(true);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: preserves operands through nested unary and binary indexes", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[(2 + ~index) * (index - 1)];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("bufferStore: rejects fixed indexes outside signed displacement range before loading a local base", () => {
  const ctx = compile(`let values = [1];`);
  const id = getBuffer("values", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  const index = ts.factory.createNumericLiteral("0x40000000");
  const before = ctx.instructs.length;

  expect(bufferStore("values", index, ts.factory.createNumericLiteral(9), id, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("bufferLoad: rejects fixed indexes outside signed displacement range before loading the base", () => {
  const ctx = compile(`const index = 0x40000000; let values = [7];`);
  const id = getBuffer("values", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  const index = ts.factory.createIdentifier("index");
  const before = ctx.instructs.length;

  expect(bufferLoad(0, "values", index, id, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("bufferLoad: resolves numeric constant identifiers as fixed indexes", () => {
  const ctx = compile(`const index = 0; let values = [7];`);
  const id = getBuffer("values", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  const index = ts.factory.createIdentifier("index");
  const before = ctx.instructs.length;
  expect(bufferLoad(0, "values", index, id, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
});

test("bufferLoad: preserves signedness metadata when resolving element width", () => {
  // Use two real buffers and compare their actual interned IDs. Buffer IDs
  // are intern-table indices, not a separate one-based allocation counter.
  const ctx = compile(`let padding = [0]; let values = [1];`);
  const paddingId = getBuffer("padding", ctx);
  const id = getBuffer("values", ctx);
  expect(paddingId).toBeGreaterThanOrEqual(0);
  expect(id).toBeGreaterThanOrEqual(0);
  expect(id).not.toBe(paddingId);
  ctx.bufferSizes[id] = 1;
  ctx.bufferSigned[id] = 1;
  ctx.bufferSigned[paddingId] = 0;
  const index = ts.factory.createNumericLiteral(0);
  const before = ctx.instructs.length;

  expect(bufferLoad(0, "values", index, id, ctx)).toBe(true);
  expect(findBytes(ctx.instructs, [0x49, 0x0f, 0xbe], before)).toBeGreaterThanOrEqual(0);
});

test("bufferLoad: rejects a destination that aliases a local array base before emitting instructions", () => {
  const ctx = compile(`function read() { let values = [1]; let index = 0; }`);
  const id = getBuffer("values", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  const index = ts.factory.createIdentifier("index");
  const before = ctx.instructs.length;

  expect(bufferLoad(8, "values", index, id, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("bufferLoad: rejects unsupported indexes before loading a local base", () => {
  const ctx = compile(`function read() { let values = [1]; }`);
  const id = getBuffer("values", ctx);
  expect(id).toBeGreaterThanOrEqual(0);
  const unsupportedIndex = ts.factory.createBinaryExpression(
    ts.factory.createNumericLiteral(1),
    ts.SyntaxKind.AsteriskToken,
    ts.factory.createNumericLiteral(2),
  );
  const before = ctx.instructs.length;

  expect(bufferLoad(0, "values", unsupportedIndex, id, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});


test("source-table ElementAccessExpression lowers computed indexes through the self-host evaluator", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 1;`);
  const table = parse(`values[(index + 1) * 2];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("source-table ElementAccessExpression: preserves the buffer base while lowering a computed index", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 1;`);
  const table = parse(`values[(index + 1) * 2];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  const emitted = new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length));
  expect(findBytes(emitted, [0x41, 0x50])).toBeGreaterThanOrEqual(0);
  expect(findBytes(emitted, [0x41, 0x58])).toBeGreaterThanOrEqual(0);
  expect(hasScaledArrayLoad(emitted)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: rejects unsupported indexes before loading the base", () => {
  const ctx = compile(`let values = [3, 4, 5]; let index = 1;`);
  const table = parse(`values[index ** 2];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("ElementAccessExpression: folds 64-bit OR before modulo", () => {
  const ctx = compile(`let values = [0, 1, 2, 3, 4];`);
  const source = ts.createSourceFile("index.ts", "values[(4294967296 | 3) % 5];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(findBytes(ctx.instructs, [0x49, 0x8b, 0x40, 0x20], before)).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds 64-bit AND before modulo", () => {
  const ctx = compile(`let values = [0, 1, 2, 3, 4];`);
  const source = ts.createSourceFile("index.ts", "values[(4294967297 & 4294967296) % 5];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(findBytes(ctx.instructs, [0x49, 0x8b, 0x40, 0x08], before)).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds 64-bit XOR before modulo", () => {
  const ctx = compile(`let values = [0, 1, 2, 3, 4];`);
  const source = ts.createSourceFile("index.ts", "values[(4294967296 ^ 3) % 5];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(findBytes(ctx.instructs, [0x49, 0x8b, 0x40, 0x20], before)).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds bitwise constants with native 64-bit semantics", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile(
    "index.ts",
    "values[(~4294967296) - (-4294967297)];",
    ts.ScriptTarget.Latest,
    true,
  );
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(hasScaledArrayLoad(new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length)))).toBe(false);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: folds bitwise constants with native 64-bit semantics", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const table = parse(`values[(~4294967296) - (-4294967297)];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(hasScaledArrayLoad(new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length)))).toBe(false);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("ElementAccessExpression: folds bitwise-not constant indexes into fixed displacements", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[~0];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;

  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
  expect(findBytes(ctx.instructs, [0x49, 0x8b, 0x40, 0xf8], before)).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: folds bitwise-not constant indexes into fixed displacements", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const table = parse(`values[~0];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  expect(findBytes(ctx.instructs, [0x49, 0x8b, 0x40, 0xf8], before)).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: accepts bitwise-not constant modulo divisors", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const table = parse(`values[index % ~1];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(hasScaledArrayLoad(ctx.instructs)).toBe(true);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: rejects out-of-range literal displacement before loading the base", () => {
  const ctx = compile(`let values = [3, 4, 5];`);
  const table = parse(`values[0x40000000];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("source-table ElementAccessExpression: accepts numeric separators in literal indexes", () => {
  const ctx = compile(`let values = [3, 4];`);
  const table = parse(`values[1_000];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table parser preserves optional ElementAccess metadata", () => {
  const table = parse(`values?.[index];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  expect(table.flags[access] & AST_FLAG_OPTIONAL_ACCESS).toBe(AST_FLAG_OPTIONAL_ACCESS);
});

test("source-table ElementAccessExpression: rejects optional access before emitting instructions", () => {
  const ctx = compile(`let values = [3, 4, 5]; let index = 1;`);
  const table = parse(`values?.[index];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});


test("ElementAccessExpression: rejects fractional constant division indexes", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const source = ts.createSourceFile("index.ts", "values[3 / 2];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;
  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("source-table ElementAccessExpression: rejects fractional constant division indexes", () => {
  const ctx = compile(`let values = [3, 4, 5, 6];`);
  const table = parse(`values[3 / 2];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;
  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
});

test("ElementAccessExpression: rejects modulo divisors with unsafe intermediate constant arithmetic", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const source = ts.createSourceFile("index.ts", "values[index % ((9007199254740991 * 2) - 9007199254740991)];", ts.ScriptTarget.Latest, true);
  const statement = source.statements[0] as ts.ExpressionStatement;
  const before = ctx.instructs.length;
  expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table ElementAccessExpression: rejects modulo divisors with unsafe intermediate constant arithmetic", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const table = parse(`values[index % ((9007199254740991 * 2) - 9007199254740991)];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;
  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([`expression ElementAccessExpression cannot be lowered`]);
});


test("bufferStore: lowers bitwise computed indexes through the shared index path", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const id = getBuffer("values", ctx);
  const source = ts.createSourceFile("index.ts", "values[(index | 1) & 3] = 9;", ts.ScriptTarget.Latest, true);
  const assignment = (source.statements[0] as ts.ExpressionStatement).expression as ts.BinaryExpression;
  const access = assignment.left as ts.ElementAccessExpression;
  const before = ctx.instructs.length;

  expect(bufferStore("values", access.argumentExpression, assignment.right, id, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(findBytes(ctx.instructs, [0x4b, 0x89])).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("bufferStore: lowers modulo indexes with a safe constant divisor", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const id = getBuffer("values", ctx);
  const source = ts.createSourceFile("index.ts", "values[index % 2] = 9;", ts.ScriptTarget.Latest, true);
  const assignment = (source.statements[0] as ts.ExpressionStatement).expression as ts.BinaryExpression;
  const access = assignment.left as ts.ElementAccessExpression;
  const before = ctx.instructs.length;

  expect(bufferStore("values", access.argumentExpression, assignment.right, id, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("bufferStore: rejects modulo indexes with unsafe intermediate divisor arithmetic before emitting", () => {
  const ctx = compile(`let values = [3, 4, 5, 6]; let index = 7;`);
  const id = getBuffer("values", ctx);
  const source = ts.createSourceFile(
    "index.ts",
    "values[index % ((9007199254740991 * 2) - 9007199254740991)] = 9;",
    ts.ScriptTarget.Latest,
    true,
  );
  const assignment = (source.statements[0] as ts.ExpressionStatement).expression as ts.BinaryExpression;
  const access = assignment.left as ts.ElementAccessExpression;
  const before = ctx.instructs.length;

  expect(bufferStore("values", access.argumentExpression, assignment.right, id, ctx,
    (dest, expression, context) => expr(dest, expression, context))).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table array assignment: rejects modulo divisors with unsafe intermediate arithmetic before emitting", () => {
  const ctx = compile(`let values = [1, 2, 3, 4]; let index = 7;`);
  const table = parse(`values[index % ((9007199254740991 * 2) - 9007199254740991)] = 9;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table array assignment: rejects unsafe numeric values before emitting", () => {
  for (const expression of ["values[1] = 9007199254740992;", "values[index] = 9007199254740992;"]) {
    const ctx = compile(`let values = [1, 2, 3, 4]; let index = 1;`);
    const table = parse(expression);
    const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
    expect(assignment).toBeGreaterThanOrEqual(0);
    const left = table.firstChildren[assignment];
    const right = table.nextSiblings[left];
    const before = ctx.instructs.length;

    expect(assignTableElement(table, left, right, ctx,
      (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(false);
    expect(ctx.instructs.length).toBe(before);
    expect(Array.from(ctx.warnings)).toEqual([]);
  }
});

test("source-table array assignment: rejects unsafe negative numeric values before emitting", () => {
  for (const expression of ["values[1] = -9007199254740992;", "values[index] = -9007199254740992;"]) {
    const ctx = compile(`let values = [1, 2, 3, 4]; let index = 1;`);
    const table = parse(expression);
    const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
    expect(assignment).toBeGreaterThanOrEqual(0);
    const left = table.firstChildren[assignment];
    const right = table.nextSiblings[left];
    const before = ctx.instructs.length;

    expect(assignTableElement(table, left, right, ctx,
      (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(false);
    expect(ctx.instructs.length).toBe(before);
    expect(Array.from(ctx.warnings)).toEqual([]);
  }
});

test("source-table array assignment: accepts numeric separators in indexes and values", () => {
  for (const expression of ["values[1_0] = 9_000;", "values[index] = 9_000;"]) {
    const ctx = compile(`let values = [1, 2, 3, 4]; let index = 1;`);
    const table = parse(expression);
    const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
    expect(assignment).toBeGreaterThanOrEqual(0);
    const left = table.firstChildren[assignment];
    const right = table.nextSiblings[left];
    const before = ctx.instructs.length;

    expect(assignTableElement(table, left, right, ctx,
      (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(true);
    expect(ctx.instructs.length).toBeGreaterThan(before);
    expect(Array.from(ctx.warnings)).toEqual([]);
  }
});

test("source-table array assignment: uses an immediate store for a literal index and value", () => {
  const ctx = compile(`let values = [1, 2, 3, 4];`);
  const table = parse(`values[1] = 9;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(true);
  expect(findBytes(ctx.instructs, [0x49, 0xc7, 0x40, 0x08, 0x09, 0, 0, 0], before)).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table array assignment: preserves the buffer base for a variable value at a literal index", () => {
  const ctx = compile(`let values = [1, 2, 3, 4]; let value = 9;`);
  const table = parse(`values[1] = value;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(true);
  const emitted = new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length));
  expect(findBytes(emitted, [0x41, 0x50])).toBeGreaterThanOrEqual(0);
  expect(findBytes(emitted, [0x41, 0x58])).toBeGreaterThanOrEqual(0);
  expect(findBytes(emitted, [0x49, 0x89, 0x40, 0x08])).toBeGreaterThanOrEqual(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table array assignment: preserves operands through nested unary and binary indexes", () => {
  const ctx = compile(`let values = [1, 2, 3, 4]; let index = 2;`);
  const table = parse(`values[(2 + ~index) * (index - 1)] = 9;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("source-table array assignment: lowers computed bitwise indexes", () => {
  const ctx = compile(`let values = [1, 2, 3, 4]; let index = 1;`);
  const table = parse(`values[(index | 1) & 3] = 9;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("source-table array assignment: accepts signed numeric separators in indexes and values", () => {
  const ctx = compile(`let values = [1, 2, 3, 4];`);
  const table = parse(`values[-1_0] = -9_000;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("source-table array assignment: rejects unsafe unary-positive numeric values before emitting", () => {
  const ctx = compile(`let values = [1, 2, 3, 4];`);
  const table = parse(`values[1] = +9007199254740992;`);
  const assignment = table.kinds.findIndex((kind, index) => kind === SyntaxKind.BinaryExpression &&
    table.kinds[table.firstChildren[index]] === SyntaxKind.ElementAccessExpression);
  expect(assignment).toBeGreaterThanOrEqual(0);
  const left = table.firstChildren[assignment];
  const right = table.nextSiblings[left];
  const before = ctx.instructs.length;

  expect(assignTableElement(table, left, right, ctx,
    (dest, ast, context, index) => expr(dest, ast, context, index))).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("source-table ElementAccessExpression: rejects a missing index before loading the buffer", () => {
  const ctx = compile(`let values = [1, 2, 3];`);
  const table = parse(`values[];`);
  const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const before = ctx.instructs.length;

  expect(expr(0, table, ctx, access)).toBe(false);
  expect(ctx.instructs.length).toBe(before);
  expect(Array.from(ctx.warnings)).toEqual([`expression ElementAccessExpression cannot be lowered`]);
});


test("ElementAccessExpression: applies JavaScript 32-bit shift coercion to constant indexes", () => {
  for (const [expression, displacement] of [
    ["values[4294967297 << 0];", 0x08],
    ["values[-1 >> 32];", -0x08],
    ["values[4294967295 >>> 31];", 0x08],
  ] as const) {
    const ctx = compile(`let values = [3, 4, 5, 6];`);
    const source = ts.createSourceFile("index.ts", expression, ts.ScriptTarget.Latest, true);
    const statement = source.statements[0] as ts.ExpressionStatement;
    const before = ctx.instructs.length;

    expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
    expect(findBytes(ctx.instructs, [0x49, 0x8b, 0x40, displacement & 0xff], before)).toBeGreaterThanOrEqual(0);
    expect(hasScaledArrayLoad(new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length)))).toBe(false);
    expect(Array.from(ctx.warnings)).toEqual([]);
  }
});

test("source-table ElementAccessExpression: applies JavaScript 32-bit shift coercion to constant indexes", () => {
  for (const [expression, displacement] of [
    ["values[4294967297 << 0];", 0x08],
    ["values[-1 >> 32];", -0x08],
    ["values[4294967295 >>> 31];", 0x08],
  ] as const) {
    const ctx = compile(`let values = [3, 4, 5, 6];`);
    const table = parse(expression);
    const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
    expect(access).toBeGreaterThanOrEqual(0);
    const before = ctx.instructs.length;

    expect(expr(0, table, ctx, access)).toBe(true);
    expect(findBytes(ctx.instructs, [0x49, 0x8b, 0x40, displacement & 0xff], before)).toBeGreaterThanOrEqual(0);
    expect(hasScaledArrayLoad(new Bytes(ctx.instructs.buffer.subarray(before, ctx.instructs.length)))).toBe(false);
    expect(Array.from(ctx.warnings)).toEqual([]);
  }
});


test("ElementAccessExpression: masks negative JavaScript shift counts to five bits", () => {
  for (const [expression, displacement] of [
    ["values[1 << -31];", 0x10],
    ["values[8 >>> -1];", 0x00],
    ["values[-8 >> -1];", -0x08],
  ] as const) {
    const ctx = compile(`let values = [3, 4, 5, 6];`);
    const source = ts.createSourceFile("index.ts", expression, ts.ScriptTarget.Latest, true);
    const statement = source.statements[0] as ts.ExpressionStatement;
    const before = ctx.instructs.length;

    expect(expressionElementAccess(0, statement.expression as ts.ElementAccessExpression, ctx)).toBe(true);
    const loadPattern = displacement === 0
      ? [0x49, 0x8b, 0x00]
      : [0x49, 0x8b, 0x40, displacement & 0xff];
    expect(findBytes(ctx.instructs, loadPattern, before)).toBeGreaterThanOrEqual(0);
    expect(Array.from(ctx.warnings)).toEqual([]);
  }
});

test("source-table ElementAccessExpression: masks negative JavaScript shift counts to five bits", () => {
  for (const [expression, displacement] of [
    ["values[1 << -31];", 0x10],
    ["values[8 >>> -1];", 0x00],
    ["values[-8 >> -1];", -0x08],
  ] as const) {
    const ctx = compile(`let values = [3, 4, 5, 6];`);
    const table = parse(expression);
    const access = table.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
    expect(access).toBeGreaterThanOrEqual(0);
    const before = ctx.instructs.length;

    expect(expr(0, table, ctx, access)).toBe(true);
    const loadPattern = displacement === 0
      ? [0x49, 0x8b, 0x00]
      : [0x49, 0x8b, 0x40, displacement & 0xff];
    expect(findBytes(ctx.instructs, loadPattern, before)).toBeGreaterThanOrEqual(0);
    expect(Array.from(ctx.warnings)).toEqual([]);
  }
});


test("source string-array parameters concatenate and push runtime strings", () => {
  const ctx = compile(`
    function appendExtensionCandidates(candidates: string[], base: string, extension: string) {
      candidates.push(base + extension);
    }
    const candidates: string[] = [];
    appendExtensionCandidates(candidates, "src/", ".ts");
    let first = candidates[0];
  `, { deferPluginErrors: true });
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("ElementAccessExpression constant folding preserves native 64-bit bitwise semantics", () => {
  const ctx = compile("");
  const source = ts.createSourceFile(
    "element-index-bitwise.ts",
    [
      "const andValue = 4294967297 & 3;",
      "const orValue = 4294967296 | 1;",
      "const xorValue = 4294967296 ^ 4294967299;",
      "const notValue = ~4294967294;",
    ].join(" "),
    ts.ScriptTarget.Latest,
    true,
  );
  const expressions = source.statements.map(statement =>
    (statement as ts.VariableStatement).declarationList.declarations[0].initializer!,
  );

  expect(expressions.map(expression => elementIndexConstant(expression, ctx)))
    .toEqual([1, 4294967297, 3, -4294967295]);
});
