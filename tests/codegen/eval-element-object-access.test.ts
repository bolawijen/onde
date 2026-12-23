import { identifierTextForId } from "../../node_modules/ast";
import { expect, test } from "bun:test";
import { compile, parse } from "../harness";
import { astNameId, astTextEquals } from "../../node_modules/codegen/ast-text";
import createContext, { PARAM_LAYOUT_AST_TABLE } from "../../node_modules/codegen/context";
import { tableObjectAccess, tablePropertyAccess } from "../../node_modules/codegen/eval-property-access";
import { tableElementLoadWidth, tableElementStoreWidth, typedArrayElementWidth } from "../../node_modules/codegen/eval-element-access";
import { readIntern, writeIntern, writeNameLocation } from "../../node_modules/codegen/name";
import { createObjectLayout, objectPropertySlot, PROP_NUMBER, PROP_OBJECT } from "../../node_modules/codegen/tables";
import { SyntaxKind } from "../../node_modules/syntax";
import { parse as parseNative } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";

test("AstTable property access falls back when a parameter has an incomplete inferred layout", () => {
  for (const [source, propertyName] of [
    ["function read(table: AstTable) { return table.kinds; }", "kinds"],
    ["function read(table: AstTable) { return table.kinds.length; }", "length"],
    ["function read(table: AstTable) { return table.nextSiblings; }", "nextSiblings"],
  ] as const) {
    const ast = parse(source);
    const ctx = createContext();
    const tableId = writeIntern("table", ctx);
    writeIntern("kinds", ctx);
    const nextSiblingsId = writeIntern("nextSiblings", ctx);
    const unrelatedId = writeIntern("unrelated", ctx);
    const tableNode = ast.identify("table");
    const partialLayout = createObjectLayout(
      propertyName === "nextSiblings" ? [unrelatedId, nextSiblingsId] : [unrelatedId], ctx,
    );
    ctx.objectLayouts[tableId] = partialLayout;

    ctx.activeFunction = 0;
    ctx.funcSources[0] = ast;
    ctx.funcStmts[0] = ast.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);
    ctx.funcParamStarts[0] = 0;
    ctx.funcParamCounts[0] = 1;
    ctx.funcParamNames[0] = tableId;
    ctx.funcParamLayoutStates = new Uint8Array([PARAM_LAYOUT_AST_TABLE]);
    ctx.funcParamLayoutIds[0] = partialLayout;
    writeNameLocation(tableId, ctx);

    const propertyId = writeIntern(propertyName, ctx);
    const propertyAccess = ast.kinds.findIndex((kind, index) => {
      if (kind !== SyntaxKind.PropertyAccessExpression) return false;
      const receiver = ast.firstChildren[index];
      const property = receiver < 0 ? -1 : ast.nextSiblings[receiver];
      return property >= 0 && astNameId(ast, property, ctx) === propertyId;
    });

    expect(astNameId(ast, tableNode, ctx)).toBe(tableId);
    expect(propertyAccess).toBeGreaterThanOrEqual(0);
    const resolved = tableObjectAccess(ast, propertyAccess, ctx, () => false);
    expect(resolved).toBeDefined();
    if (propertyName === "nextSiblings") expect(resolved?.offset).toBe(4 * 8);
    if (propertyName === "kinds") expect(resolved?.offset).toBe(2 * 8);
    if (propertyName === "length") expect(resolved?.offset).toBe(-16);
    expect(tablePropertyAccess(0, ast, propertyAccess, ctx, () => false)).toBe(true);
  }
});

test("AstTable SoA columns and Bytes fields expose their runtime lengths", () => {
  const ctx = compile(
    "function countAstColumns(table) { " +
    "return table.kinds.length + table.firstChildren.length + table.nextSiblings.length + " +
    "table.starts.length + table.operatorKinds.length + table.numericValues.length + " +
    "table.nameIds.length + table.literalStarts.length + table.literalLengths.length + " +
    "table.literalValid.length + table.parameterTypes.length + table.parameterInitializers.length + table.returnTypes.length + " +
    "table.modifiers.length + table.tails.length + table.owners.length + table.ends.length + " +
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

test("typed-array element access preserves AstTable column widths and signedness", () => {
  const fields = [
    ["kinds", 1],
    ["firstChildren", -4],
    ["nextSiblings", -4],
    ["starts", 4],
    ["operatorKinds", 2],
    ["numericValues", 8],
    ["nameIds", -4],
    ["literalStarts", 4],
    ["literalLengths", 4],
    ["literalValid", 1],
    ["parameterTypes", -4],
    ["parameterInitializers", -4],
    ["returnTypes", -4],
    ["modifiers", 2],
    ["tails", -4],
    ["owners", -4],
    ["ends", 4],
  ] as const;
  const declarations = fields.map(([field], index) =>
    "const value" + index + " = table." + field + "[index];"
  );
  const ast = parse("function read(table, index) { " + declarations.join(" ") + " return value0; }");
  const actual: number[] = [];

  for (let node = 0; node < ast.kinds.length; node++) {
    if (ast.kinds[node] !== SyntaxKind.ElementAccessExpression) continue;
    const object = ast.firstChildren[node];
    const receiver = ast.firstChildren[object];
    const property = ast.nextSiblings[receiver];
    const field = fields.find(([name]) => astTextEquals(ast, property, name) === true);
    if (field) actual.push(typedArrayElementWidth(ast, object) ?? 0);
  }

  expect(actual).toEqual(fields.map(([, width]) => width));
});

test("similarly named fields on unrelated objects keep ordinary element widths", () => {
  const ast = parse("function read(other, index) { return other.kinds[index]; }");
  const access = ast.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  const object = ast.firstChildren[access];
  expect(typedArrayElementWidth(ast, object)).toBeUndefined();
  expect(tableElementLoadWidth(ast, object)).toBe(8);
});

test("ordinary property-backed arrays retain eight-byte loads and Bytes buffers use byte loads", () => {
  const valuesAst = parse("function read(state, index) { return state.values[index]; }");
  const valuesAccess = valuesAst.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  const valuesObject = valuesAst.firstChildren[valuesAccess];

  expect(typedArrayElementWidth(valuesAst, valuesObject)).toBeUndefined();
  expect(tableElementLoadWidth(valuesAst, valuesObject)).toBe(8);

  const bytesAst = parse("function read(state, index) { return state.bytes.buffer[index]; }");
  const bytesAccess = bytesAst.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  const bytesObject = bytesAst.firstChildren[bytesAccess];
  expect(tableElementLoadWidth(bytesAst, bytesObject)).toBe(1);
});


test("AstTable parameter aliases use canonical slots without relying on local names", () => {
  for (const name of ["sourceTable", "list"]) {
    const ast = parse(`function read(${name}: AstTable) { return ${name}.nextSiblings; }`);
    const ctx = createContext();
    const rootId = writeIntern(name, ctx);
    const fieldId = writeIntern("nextSiblings", ctx);
    const unrelatedId = writeIntern("unrelated", ctx);
    const partialLayout = createObjectLayout([unrelatedId, fieldId], ctx);
    const declaration = ast.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);

    ctx.activeFunction = 0;
    ctx.funcSources[0] = ast;
    ctx.funcStmts[0] = declaration;
    ctx.funcParamStarts[0] = 0;
    ctx.funcParamCounts[0] = 1;
    ctx.funcParamNames[0] = rootId;
    ctx.funcParamLayoutStates = new Uint8Array([PARAM_LAYOUT_AST_TABLE]);
    ctx.funcParamLayoutIds[0] = partialLayout;
    writeNameLocation(rootId, ctx);

    const propertyAccess = ast.kinds.findIndex((kind, index) => {
      if (kind !== SyntaxKind.PropertyAccessExpression) return false;
      const receiver = ast.firstChildren[index];
      const property = receiver < 0 ? -1 : ast.nextSiblings[receiver];
      return receiver >= 0 && astNameId(ast, receiver, ctx) === rootId && property >= 0 &&
        astNameId(ast, property, ctx) === fieldId;
    });
    const resolved = tableObjectAccess(ast, propertyAccess, ctx, () => false);
    expect(resolved?.offset).toBe(4 * 8);
  }
});

test("AstTable values loaded from CompilerContext AstTable arrays keep canonical slots", () => {
  const ast = parse(
    "function read(ctx, index) { " +
    "const candidate = ctx.localModuleImportTables[index]; return candidate.source; }",
  );
  const ctx = createContext();
  const candidateId = writeIntern("candidate", ctx);
  const sourceId = writeIntern("source", ctx);
  const declaration = ast.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);
  writeNameLocation(candidateId, ctx);
  const propertyAccess = ast.kinds.findIndex((kind, index) => {
    if (kind !== SyntaxKind.PropertyAccessExpression) return false;
    const receiver = ast.firstChildren[index];
    const property = receiver < 0 ? -1 : ast.nextSiblings[receiver];
    return receiver >= 0 && astNameId(ast, receiver, ctx) === candidateId && property >= 0 &&
      astNameId(ast, property, ctx) === sourceId;
  });

  ctx.activeFunction = 0;
  ctx.funcSources[0] = ast;
  ctx.funcStmts[0] = declaration;
  const resolved = tableObjectAccess(ast, propertyAccess, ctx, () => false);
  expect(resolved?.offset).toBe(0);
});

test("untyped objects named table keep their inferred property layout", () => {
  const ast = parse("function read(table) { return table.kinds; }");
  const ctx = createContext();
  const tableId = writeIntern("table", ctx);
  const unrelatedId = writeIntern("unrelated", ctx);
  const kindsId = writeIntern("kinds", ctx);
  const layout = createObjectLayout([unrelatedId, kindsId], ctx);
  ctx.objectLayouts[tableId] = layout;
  writeNameLocation(tableId, ctx);
  const propertyAccess = ast.kinds.findIndex(kind => kind === SyntaxKind.PropertyAccessExpression);
  const resolved = tableObjectAccess(ast, propertyAccess, ctx, () => false);
  expect(resolved?.offset).toBe(8);
});


test("AstTable parameter metadata survives equivalent source-table wrappers", () => {
  const ast = parse("function read(sourceTable: AstTable) { return sourceTable.source; }");
  const separateBytes = new Bytes(ast.source.buffer, ast.source.length);
  const sourceWrapper = parseNative(separateBytes);
  const ctx = createContext();
  const rootId = writeIntern("sourceTable", ctx);
  const sourceId = writeIntern("source", ctx);
  const declaration = ast.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);
  const propertyAccess = ast.kinds.findIndex((kind, index) => {
    if (kind !== SyntaxKind.PropertyAccessExpression) return false;
    const receiver = ast.firstChildren[index];
    const property = receiver < 0 ? -1 : ast.nextSiblings[receiver];
    return receiver >= 0 && astNameId(ast, receiver, ctx) === rootId && property >= 0 &&
      astNameId(ast, property, ctx) === sourceId;
  });

  ctx.activeFunction = 0;
  ctx.funcSources[0] = sourceWrapper;
  ctx.funcStmts[0] = declaration;
  ctx.funcParamStarts[0] = 0;
  ctx.funcParamCounts[0] = 1;
  ctx.funcParamNames[0] = rootId;
  ctx.funcParamLayoutStates = new Uint8Array([PARAM_LAYOUT_AST_TABLE]);
  writeNameLocation(rootId, ctx);

  const resolved = tableObjectAccess(ast, propertyAccess, ctx, () => false);
  expect(resolved?.offset).toBe(0);
});


test("compiled AstTable parameters use canonical field and element access in any parameter position", () => {
  for (const source of [
    "function read(table: AstTable, index: number) { return index >= 0 && table.nextSiblings[index] === -1; }",
    "function read(index: number, table: AstTable) { return index >= 0 && table.nextSiblings[index] === -1; }",
  ]) {
    const ctx = compile(source);
    expect(Array.from(ctx.warnings)).toEqual([]);
    expect(ctx.instructs.length).toBeGreaterThan(0);
  }
});


test("CompilerContext parameter-layout state indexed accesses stay byte-sized", () => {
  const ast = parse("function read(ctx, index) { return ctx.funcParamLayoutStates[index]; }");
  const element = ast.kinds.findIndex(kind => kind === SyntaxKind.ElementAccessExpression);
  const object = ast.firstChildren[element];
  expect(typedArrayElementWidth(ast, object)).toBe(1);
  expect(tableElementLoadWidth(ast, object)).toBe(1);
  expect(tableElementStoreWidth(ast, object)).toBe(1);
});


test("AstTable source parameter declaration is authoritative when cached layout state is unknown", () => {
  const source = "function read(sourceTable: AstTable) { return sourceTable.nextSiblings; }";
  const bytes = new Bytes(source.length);
  bytes.writeUtf8(source);
  const ast = parseNative(bytes);
  const ctx = createContext();
  const rootId = writeIntern("sourceTable", ctx);
  writeIntern("nextSiblings", ctx);
  const declaration = ast.kinds.findIndex(kind => kind === SyntaxKind.FunctionDeclaration);
  let parameter = ast.firstChildren[declaration];
  parameter = ast.nextSiblings[parameter];
  const propertyAccess = ast.kinds.findIndex(kind => kind === SyntaxKind.PropertyAccessExpression);
  const parameterName = parameter;

  ctx.activeFunction = 0;
  ctx.funcSources[0] = ast;
  ctx.funcStmts[0] = declaration;
  ctx.funcParamStarts[0] = 0;
  ctx.funcParamCounts[0] = 1;
  ctx.funcParamNames[0] = rootId;
  ctx.funcParamLayoutStates = new Uint8Array([0]);
  writeNameLocation(rootId, ctx);

  expect(identifierTextForId(ast.parameterTypes[parameter])).toBe("AstTable");
  expect(astNameId(ast, parameterName, ctx)).toBe(rootId);
  expect(tableObjectAccess(ast, propertyAccess, ctx, () => false)?.offset).toBe(4 * 8);
});


test("AstTable numeric-literal safe-integer column uses byte element width", () => {
  const ast = parse(
    "function read(table, index) { return table.numericLiteralSafeIntegers[index]; }",
  );
  const access = ast.kinds.findIndex((kind) => kind === SyntaxKind.ElementAccessExpression);
  const object = ast.firstChildren[access];

  expect(access).toBeGreaterThanOrEqual(0);
  expect(typedArrayElementWidth(ast, object)).toBe(1);
  expect(tableElementLoadWidth(ast, object)).toBe(1);
});
