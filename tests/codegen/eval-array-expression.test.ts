import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { generateModules } from "../../node_modules/codegen";
import { readIntern } from "../../node_modules/codegen/name";
import { compile } from "../harness";
import { expr } from "../../node_modules/codegen/eval";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse } from "../harness";

function arrayNode(source: string): { table: ReturnType<typeof parse>; index: number } {
  const table = parse(source);
  const index = table.kinds.findIndex((kind) => kind === SyntaxKind.ArrayLiteralExpression);
  expect(index).toBeGreaterThanOrEqual(0);
  return { table, index };
}

test("array literal element classification handles nested spreads without Array.every", () => {
  const ctx = compile(`
    const numbers = [1, 2, ...[3, 4]];
    const strings = ["first", "second"];
  `);
  const numbersId = readIntern("numbers", ctx);
  const stringsId = readIntern("strings", ctx);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.integerArrayVars[numbersId]).toBe(1);
  expect(ctx.bufferSigned[stringsId]).toBe(1);
});

test("array literal expressions allocate a runtime array value", () => {
  const { table, index } = arrayNode("consume([1, 2, 3]);");
  const ctx = createContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("array literal expressions materialize nested arrays recursively", () => {
  const { table, index } = arrayNode("consume([1, [2, [3]], 4]);");
  const ctx = createContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(80);
});

test("array literal expressions expand nested literal spreads", () => {
  const { table, index } = arrayNode("consume([1, ...[2, ...[3]], 4]);");
  const ctx = createContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("array literal expressions preserve omitted elements as zero-initialized slots", () => {
  const { table, index } = arrayNode("consume([1, , 3]);");
  const ctx = createContext();

  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("array literal expressions reject dynamic spreads before allocating", () => {
  const table = parse("let source = [1, 2]; consume([...source]);");
  let index = -1;
  for (let node = 0; node < table.nodeCount; node++) {
    if (table.kinds[node] !== SyntaxKind.ArrayLiteralExpression) continue;
    const spread = table.firstChildren[node];
    if (spread === -1 || table.kinds[spread] !== SyntaxKind.SpreadElement) continue;
    const source = table.firstChildren[spread];
    if (source !== -1 && table.kinds[source] === SyntaxKind.Identifier) {
      index = node;
      break;
    }
  }
  expect(index).toBeGreaterThanOrEqual(0);

  const ctx = createContext();
  expect(expr(0, table, ctx, index)).toBe(false);
  expect(ctx.instructs.length).toBe(0);
});

test("array literal call arguments preserve previously lowered ABI arguments", () => {
  const table = parse(
    "function accept(first, values) { return first; } " +
    "const result = accept(7, [8, [9, 10]]);",
  );
  const ctx = createContext();

  generateModules(table, [], ctx);
  expect(ctx.warnings.size).toBe(0);
  expect(ctx.callFuncs.length).toBe(1);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("packed identifier array length uses the registered buffer layout", () => {
  const ctx = compile("let values = [1, 2, 3]; const length = values.length;");
  const valuesId = readIntern("values", ctx);

  expect(ctx.arrayVars[valuesId]).toBe(1);
  expect(ctx.bufferLengths[valuesId]).toBe(3);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("packed typed-array expression interns its constructor from the AST span", () => {
  const table = parse("new Uint16Array(4);");
  const index = table.kinds.findIndex((kind) => kind === SyntaxKind.NewExpression);
  const ctx = createContext();

  expect(index).toBeGreaterThanOrEqual(0);
  expect(expr(0, table, ctx, index)).toBe(true);
  expect(ctx.instructs.length).toBeGreaterThan(0);
  expect(Array.from(ctx.warnings)).toEqual([]);
});

test("packed array and byte declarations allocate storage from intern ids", () => {
  const ctx = compile(
    "let values = [1, 2, 3]; " +
    "let bytes = new Bytes(16); " +
    "let words = new Uint16Array(4);",
  );
  const valuesId = readIntern("values", ctx);
  const bytesId = readIntern("bytes", ctx);
  const wordsId = readIntern("words", ctx);

  expect(ctx.bufferSizes[valuesId]).toBe(8);
  expect(ctx.bufferLengths[valuesId]).toBe(3);
  expect(ctx.bufferSizes[bytesId]).toBe(1);
  expect(ctx.arrayVars[bytesId]).toBe(1);
  expect(ctx.bufferSizes[wordsId]).toBe(2);
  expect(ctx.bufferLengths[wordsId]).toBe(4);
  expect(Array.from(ctx.warnings)).toEqual([]);
});


test("context byte buffers lower push through a nested property receiver", () => {
  const ctx = compile("function append(ctx) { ctx.instructs.push(7); }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("context word arrays lower push through a nested property receiver", () => {
  const ctx = compile("function append(ctx) { ctx.objectPropNames.push(7); }");

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});


test("context warning-message aliases retain their word-array element layout", () => {
  const ctx = compile(
    'function first(ctx) { const messages = ctx.warningMessages; return messages[0]; }',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("context warning-message arrays lower nested-receiver push", () => {
  const ctx = compile('function append(ctx) { ctx.warningMessages.push("failure"); }');

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Array.slice copies a runtime array without bounds", () => {
  const ctx = compile(`
    function copy(values: number[]) {
      return values.slice();
    }
    const result = copy([11, 23, 37]);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Array.slice copies a runtime array with start and end indices", () => {
  const ctx = compile(`
    function prefix(values: number[], end: number) {
      return values.slice(0, end);
    }
    const result = prefix([11, 23, 37], 2);
  `);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Array.indexOf searches native numeric arrays", () => {
  const ctx = compile("const values = [11, 23, 37]; const found = values.indexOf(23);");
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("Array.indexOf searches aliased CompilerContext word arrays", () => {
  const ctx = compile(
    "function findVariable(ctx, id) { const values = ctx.namespaceImportIds; return values.indexOf(id); }",
  );
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("compiler context word elements participate in integer binary expressions", () => {
  const ctx = compile(
    "function address(ctx, patchIndex, dataOffset) { " +
    "const result = 0x400000 + dataOffset + ctx.patchIndexes[patchIndex]; " +
    "return result; }",
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("function return arrays preserve element layout for caller indexing", () => {
  const ctx = compile(
    'function makeCandidates() { const candidates = ["first", "second"]; return candidates; } ' +
    'function selectCandidate(index) { const candidates = makeCandidates(); return candidates[index]; }',
  );
  const candidatesId = readIntern("candidates", ctx);

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.arrayVars[candidatesId]).toBe(1);
  expect(ctx.bufferSizes[candidatesId]).toBe(8);
  expect(ctx.bufferSigned[candidatesId]).toBe(1);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("optional array parameters lower nullish coalescing", () => {
  const ctx = compile(
    'function selectImports(imports?: string[]) { return imports ?? []; } ' +
    'const selected = selectImports(undefined);',
  );

  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.instructs.length).toBeGreaterThan(0);
});

test("array declarations lower booleans null arithmetic objects and nested arrays", () => {
  const ctx = compile(
    'let values = [true, null, 1 + 2, "ready", [4, 5], { value: 6 }];',
  );
  const valuesId = readIntern("values", ctx);

  expect(ctx.arrayVars[valuesId]).toBe(1);
  expect(ctx.bufferLengths[valuesId]).toBe(6);
  expect(Array.from(ctx.warnings)).toEqual([]);
  expect(ctx.arrayRegistryHeadOffset).toBeGreaterThanOrEqual(0);
});
