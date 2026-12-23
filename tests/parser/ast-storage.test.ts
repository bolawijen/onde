import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import {
  appendNode, astLiteralIsValid, astLiteralText, attachChild, createAstTable,
  finalizeAstTable, lastChild, nodeLength, numericLiteralIsSafeInteger, numericLiteralValue,
  setNodeModifier, declarationModifierKind, exportModifierKind,
} from "../../node_modules/ast";
import { parse } from "../../node_modules/parser/parse";
import { SyntaxKind } from "../../node_modules/syntax";
import { astInternId, astNameId } from "../../node_modules/codegen/ast-text";
import { internTextEquals, readInternText, readQualifiedInternId, writeIntern } from "../../node_modules/codegen/name";
import type { CompilerContext } from "../../node_modules/codegen/context";

test("new AST tables initialize index columns with complete -1 sentinels", () => {
  const ast = createAstTable(new Bytes(0));

  expect(ast.nodeCount).toBe(0);
  expect(ast.firstChildren).toEqual(new Int32Array(16).fill(-1));
  expect(ast.nextSiblings).toEqual(new Int32Array(16).fill(-1));
  expect(ast.nameIds).toEqual(new Int32Array(16).fill(-1));
  expect(ast.parameterTypes).toEqual(new Int32Array(16).fill(-1));
  expect(ast.parameterInitializers).toEqual(new Int32Array(16).fill(-1));
  expect(ast.returnTypes).toEqual(new Int32Array(16).fill(-1));
  expect(ast.tails).toEqual(new Int32Array(16).fill(-1));
  expect(ast.owners).toEqual(new Int32Array(16).fill(-1));
  expect(ast.kinds).toEqual(new Uint8Array(16));
  expect(ast.starts).toEqual(new Uint32Array(16));
});

test("AST storage stays in typed columns and grows past its initial capacity", () => {
  const ast = createAstTable(new Bytes(0));
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, 0);

  for (let i = 0; i < 32; i++) appendNode(ast, SyntaxKind.Identifier, root, i, 1);

  expect(ast.kinds).toBeInstanceOf(Uint8Array);
  expect(ast.firstChildren).toBeInstanceOf(Int32Array);
  expect(ast.nextSiblings).toBeInstanceOf(Int32Array);
  expect(ast.starts).toBeInstanceOf(Uint32Array);
  expect(ast.operatorKinds).toBeInstanceOf(Uint16Array);
  expect(ast.numericLiteralSafeIntegers).toBeInstanceOf(Uint8Array);
  expect(ast.nodeCount).toBe(33);
  expect(ast.firstChildren[root]).toBe(1);
  expect(lastChild(ast, root)).toBe(32);
  // Newly allocated Int32 columns preserve the -1 sentinel outside nodeCount.
  expect(ast.firstChildren[33]).toBe(-1);
  expect(ast.nextSiblings[33]).toBe(-1);
  expect(ast.nameIds[33]).toBe(-1);
  expect(ast.parameterInitializers[33]).toBe(-1);
  expect(ast.owners[33]).toBe(-1);
});

test("finalized AST trims columns and rejects mutation", () => {
  const ast = createAstTable(new Bytes(0));
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, 0);
  const child = appendNode(ast, SyntaxKind.Parameter, root, 0, 0);
  const initializer = appendNode(ast, SyntaxKind.NumericLiteral, -1, 0, 0);
  ast.parameterInitializers[child] = initializer;

  finalizeAstTable(ast);

  expect(ast.kinds.length).toBe(3);
  expect(ast.firstChildren.length).toBe(3);
  expect(ast.nextSiblings.length).toBe(3);
  expect(ast.starts.length).toBe(3);
  expect(ast.operatorKinds.length).toBe(3);
  expect(ast.parameterInitializers.length).toBe(3);
  expect(ast.numericLiteralSafeIntegers.length).toBe(3);
  expect(ast.parameterInitializers[child]).toBe(initializer);
  expect(ast.tails).toBeUndefined();
  expect(ast.owners).toBeInstanceOf(Int32Array);
  expect(ast.owners.length).toBe(ast.nodeCount);
  expect(ast.owners[child]).toBe(root);
  expect("lengths" in ast).toBe(false);
  expect("operatorStarts" in ast).toBe(false);
  expect("operatorLengths" in ast).toBe(false);
  expect("parents" in ast).toBe(false);
  expect("lastChildren" in ast).toBe(false);
  expect("statements" in ast).toBe(false);
  expect(lastChild(ast, root)).toBe(child);
  expect(() => attachChild(ast, root, child)).toThrow("cannot modify a finalized AST");
  expect(() => appendNode(ast, SyntaxKind.Identifier, -1, 12, 1))
    .toThrow("cannot modify a finalized AST");
});

test("finalized AST copies every typed column and preserves values and sentinels", () => {
  const ast = createAstTable(new Bytes(0));
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 4, 5);
  const child = appendNode(ast, SyntaxKind.Identifier, root, 9, 3);

  ast.kinds[root] = SyntaxKind.SourceFile;
  ast.kinds[child] = SyntaxKind.Identifier;
  ast.firstChildren[root] = child;
  ast.firstChildren[child] = -1;
  ast.nextSiblings[root] = -1;
  ast.nextSiblings[child] = -1;
  ast.starts[root] = 4;
  ast.starts[child] = 9;
  ast.operatorKinds[root] = SyntaxKind.PlusToken;
  ast.operatorKinds[child] = SyntaxKind.MinusToken;
  ast.numericValues[root] = 12.5;
  ast.numericValues[child] = -3.25;
  ast.numericLiteralSafeIntegers[root] = 1;
  ast.numericLiteralSafeIntegers[child] = 0;
  ast.nameIds[root] = 21;
  ast.nameIds[child] = -1;
  ast.literalStarts[root] = 7;
  ast.literalStarts[child] = 11;
  ast.literalLengths[root] = 2;
  ast.literalLengths[child] = 3;
  ast.literalValid[root] = 1;
  ast.literalValid[child] = 0;
  ast.parameterTypes[root] = 2;
  ast.parameterTypes[child] = 5;
  ast.parameterInitializers[root] = -1;
  ast.parameterInitializers[child] = root;
  ast.returnTypes[root] = 3;
  ast.returnTypes[child] = 4;
  setNodeModifier(ast, root, SyntaxKind.ExportKeyword);
  setNodeModifier(ast, child, SyntaxKind.ConstKeyword);
  setNodeModifier(ast, child, SyntaxKind.ExportKeyword);
  ast.owners[root] = -1;
  ast.owners[child] = root;
  ast.ends[root] = 9;
  ast.ends[child] = 12;

  const previousKinds = ast.kinds;
  finalizeAstTable(ast);

  expect(ast.kinds).not.toBe(previousKinds);
  previousKinds[root] = SyntaxKind.NumericLiteral;
  expect(ast.kinds[root]).toBe(SyntaxKind.SourceFile);
  expect([
    ast.kinds.length,
    ast.firstChildren.length,
    ast.nextSiblings.length,
    ast.starts.length,
    ast.operatorKinds.length,
    ast.numericValues.length,
    ast.numericLiteralSafeIntegers.length,
    ast.nameIds.length,
    ast.literalStarts.length,
    ast.literalLengths.length,
    ast.literalValid.length,
    ast.parameterTypes.length,
    ast.parameterInitializers.length,
    ast.returnTypes.length,
    ast.modifiers.length,
    ast.owners.length,
    ast.ends.length,
  ]).toEqual(Array(17).fill(2));

  expect(ast.kinds).toBeInstanceOf(Uint8Array);
  expect(ast.firstChildren).toBeInstanceOf(Int32Array);
  expect(ast.nextSiblings).toBeInstanceOf(Int32Array);
  expect(ast.starts).toBeInstanceOf(Uint32Array);
  expect(ast.operatorKinds).toBeInstanceOf(Uint16Array);
  expect(ast.numericValues).toBeInstanceOf(Float64Array);
  expect(ast.numericLiteralSafeIntegers).toBeInstanceOf(Uint8Array);
  expect(ast.nameIds).toBeInstanceOf(Int32Array);
  expect(ast.literalStarts).toBeInstanceOf(Uint32Array);
  expect(ast.literalLengths).toBeInstanceOf(Uint32Array);
  expect(ast.literalValid).toBeInstanceOf(Uint8Array);
  expect(ast.parameterTypes).toBeInstanceOf(Int32Array);
  expect(ast.parameterInitializers).toBeInstanceOf(Int32Array);
  expect(ast.returnTypes).toBeInstanceOf(Int32Array);
  expect(ast.modifiers).toBeInstanceOf(Uint16Array);
  expect(ast.owners).toBeInstanceOf(Int32Array);
  expect(ast.ends).toBeInstanceOf(Uint32Array);

  expect(Array.from(ast.firstChildren)).toEqual([child, -1]);
  expect(Array.from(ast.nextSiblings)).toEqual([-1, -1]);
  expect(Array.from(ast.starts)).toEqual([4, 9]);
  expect(Array.from(ast.operatorKinds)).toEqual([SyntaxKind.PlusToken, SyntaxKind.MinusToken]);
  expect(Array.from(ast.numericValues)).toEqual([12.5, -3.25]);
  expect(Array.from(ast.numericLiteralSafeIntegers)).toEqual([1, 0]);
  expect(Array.from(ast.nameIds)).toEqual([21, -1]);
  expect(Array.from(ast.literalStarts)).toEqual([7, 11]);
  expect(Array.from(ast.literalLengths)).toEqual([2, 3]);
  expect(Array.from(ast.literalValid)).toEqual([1, 0]);
  expect(Array.from(ast.parameterTypes)).toEqual([2, 5]);
  expect(Array.from(ast.parameterInitializers)).toEqual([-1, root]);
  expect(Array.from(ast.returnTypes)).toEqual([3, 4]);
  expect(declarationModifierKind(ast.modifiers[root])).toBe(SyntaxKind.Unknown);
  expect(exportModifierKind(ast.modifiers[root])).toBe(SyntaxKind.ExportKeyword);
  expect(declarationModifierKind(ast.modifiers[child])).toBe(SyntaxKind.ConstKeyword);
  expect(exportModifierKind(ast.modifiers[child])).toBe(SyntaxKind.ExportKeyword);
  expect(Array.from(ast.owners)).toEqual([-1, root]);
  expect(Array.from(ast.ends)).toEqual([9, 12]);
  expect(ast.tails).toBeUndefined();
  expect(ast.building).toBe(false);
});

test("empty AST parent has no last child", () => {
  const ast = createAstTable(new Bytes(0));
  const root = appendNode(ast, SyntaxKind.SourceFile, -1, 0, 0);

  expect(lastChild(ast, root)).toBe(-1);
});

test("numeric literal safe-integer classification is stored in the AST column", () => {
  const ast = parseSource(
    "const safe = 9007199254740991; const tooLarge = 9007199254740992; " +
    "const fraction = 1.25; const exponent = 1e3; const hex = 0x10;",
  );
  const numericNodes = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.NumericLiteral ? index : -1).filter(index => index !== -1);

  expect(numericNodes.map(node => numericLiteralIsSafeInteger(ast, node)))
    .toEqual([true, false, false, true, true]);
});

test("numeric literal values are parsed directly from bytes", () => {
  const ast = parseSource(
    "const separated = 1_234; const binary = 0b1010; const octal = 0o17; " +
    "const hex = 0xFF; const fraction = 1.25; const exponent = 1e3;",
  );
  const numericNodes = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.NumericLiteral ? index : -1).filter(index => index !== -1);

  expect(numericNodes.map(node => numericLiteralValue(ast, node)))
    .toEqual([1234, 10, 15, 255, 1.25, 1000]);
});

test("decimal numeric literals retain binary64 values across rounding boundaries", () => {
  const ast = parseSource(
    "const rounded = 9007199254740993; const repeating = 0.3333333333333333; " +
    "const max = 1.7976931348623157e308; const min = 5e-324; const underflow = 1e-324;",
  );
  const numericNodes = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.NumericLiteral ? index : -1).filter(index => index !== -1);

  expect(numericNodes.map(node => numericLiteralValue(ast, node)))
    .toEqual([9007199254740992, 0.3333333333333333, Number.MAX_VALUE, Number.MIN_VALUE, 0]);
});

test("BigInt literal values are accumulated from bytes without decoding source text", () => {
  const bytes = new Bytes(0);
  bytes.writeUtf8("0x20000000000001n");
  const ast = createAstTable(bytes);
  const node = appendNode(ast, SyntaxKind.BigIntLiteral, -1, 0, bytes.length);

  expect(numericLiteralValue(ast, node)).toBe(9007199254740992);
});

test("BigInt token safe-integer metadata uses the exact integer value", () => {
  const ast = parseSource("[9007199254740991n, 9007199254740992n, 0x1fffffffffffffn];");
  const nodes = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.BigIntLiteral ? index : -1).filter(index => index !== -1);

  expect(nodes.map(node => numericLiteralIsSafeInteger(ast, node)))
    .toEqual([true, false, true]);
});

test("binding aliases record the colon delimiter in AST metadata", () => {
  const ast = parseSource("const { original: local, shorthand } = source;");
  const alias = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.BindingElement && ast.operatorKinds[index] === SyntaxKind.ColonToken ? index : -1)
    .find(index => index !== -1) ?? -1;
  expect(alias).toBeGreaterThanOrEqual(0);
});

test("native AST retains runtime operands when erasing type wrappers", () => {
  const table = parseSource('const value = (("" as string) ? 1 : "fallback");');
  const conditional = Array.from(table.kinds).findIndex(
    (kind) => kind === SyntaxKind.ConditionalExpression,
  );
  expect(conditional).toBeGreaterThanOrEqual(0);

  const children: number[] = [];
  for (let child = table.firstChildren[conditional]; child !== -1; child = table.nextSiblings[child])
    children.push(child);
  expect(children).toHaveLength(3);
  expect(table.kinds[children[0]]).toBe(SyntaxKind.ParenthesizedExpression);
  expect(table.kinds[children[1]]).toBe(SyntaxKind.NumericLiteral);
  expect(table.kinds[children[2]]).toBe(SyntaxKind.StringLiteral);
  expect(table.kinds.includes(SyntaxKind.AsExpression)).toBe(false);

  const condition = table.firstChildren[children[0]];
  expect(table.kinds[condition]).toBe(SyntaxKind.StringLiteral);
});

test("computed spans cover nested expressions and empty delimiters", () => {
  const source = "const result = fn(1 + (2 * 3)); const empty = []; const nested = fn()(array[index[0]]);";
  const ast = parseSource(source);
  const spans = Array.from(ast.kinds, (kind, id) => ({
    kind,
    text: source.slice(ast.starts[id], ast.starts[id] + nodeLength(ast, id)),
  }));

  expect(spans.some((span) => span.kind === SyntaxKind.CallExpression && span.text === "fn(1 + (2 * 3))")).toBe(true);
  expect(spans.some((span) => span.kind === SyntaxKind.ArrayLiteralExpression && span.text === "[]")).toBe(true);
  expect(spans.some((span) => span.kind === SyntaxKind.CallExpression && span.text === "fn()(array[index[0]])")).toBe(true);
  expect(spans.some((span) => span.kind === SyntaxKind.ElementAccessExpression && span.text === "array[index[0]]")).toBe(true);
});

test("computed token spans use UTF-8 byte offsets", () => {
  const text = 'const word = "λ";';
  const bytes = new Bytes(0);
  bytes.writeUtf8(text);
  const ast = parse(bytes);
  const literal = ast.kinds.indexOf(SyntaxKind.StringLiteral);

  expect(ast.starts[literal]).toBe(new TextEncoder().encode('const word = ').length);
  expect(nodeLength(ast, literal)).toBe(new TextEncoder().encode('"λ"').length);
  expect(new TextDecoder().decode(ast.source.buffer.subarray(ast.starts[literal], ast.starts[literal] + nodeLength(ast, literal)))).toBe('"λ"');
  expect(bytes.length).toBe(ast.source.length);
});

test("AST identifier spans intern directly from UTF-8 bytes", () => {
  const ast = parseSource("const λ = λ + 1;");
  const identifiers = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.Identifier ? index : -1).filter((index) => index !== -1);
  const ctx = {
    internStarts: [],
    internLengths: [],
    internPool: new Bytes(0),
  } as unknown as CompilerContext;

  const missing = astNameId(ast, identifiers[0], ctx);
  const first = astInternId(ast, identifiers[0], ctx);
  const second = astNameId(ast, identifiers[1], ctx);

  expect(missing).toBe(-1);
  expect(first).toBe(second);
  expect(ctx.internStarts.length).toBe(1);
  expect(readInternText(first, ctx)).toBe("λ");
  expect(ctx.internLengths[first]).toBe(2);
});

test("interned field comparisons avoid decoding and preserve UTF-8 equality", () => {
  const ast = parseSource("const ctx = context; const λ = λ;");
  const identifiers = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.Identifier ? index : -1).filter((index) => index !== -1);
  const ctx = {
    internStarts: [],
    internLengths: [],
    internPool: new Bytes(0),
  } as unknown as CompilerContext;

  const contextId = astInternId(ast, identifiers[0], ctx);
  const lambdaId = astInternId(ast, identifiers[2], ctx);

  expect(internTextEquals(contextId, "ctx", ctx)).toBe(true);
  expect(internTextEquals(contextId, "context", ctx)).toBe(false);
  expect(internTextEquals(lambdaId, "λ", ctx)).toBe(true);
  expect(internTextEquals(lambdaId, "λx", ctx)).toBe(false);
});

test("qualified intern lookup resolves namespace-member symbols without decoding", () => {
  const ast = parseSource("Math.max(); Math.min();");
  const identifiers = Array.from(ast.kinds, (kind, index) =>
    kind === SyntaxKind.Identifier ? index : -1).filter((index) => index !== -1);
  const ctx = {
    internStarts: [],
    internLengths: [],
    internPool: new Bytes(0),
  } as unknown as CompilerContext;

  const namespaceId = astInternId(ast, identifiers[0], ctx);
  const maxId = astInternId(ast, identifiers[1], ctx);
  const minId = astInternId(ast, identifiers[3], ctx);
  const expectedMax = writeIntern("Math.max", ctx);
  const expectedMin = writeIntern("Math.min", ctx);
  const maxQualified = readQualifiedInternId(namespaceId, maxId, ctx);
  const minQualified = readQualifiedInternId(namespaceId, minId, ctx);

  expect(maxQualified).toBe(expectedMax);
  expect(minQualified).toBe(expectedMin);
  expect(readInternText(maxQualified, ctx)).toBe("Math.max");
  expect(readInternText(minQualified, ctx)).toBe("Math.min");
  expect(maxQualified).not.toBe(minQualified);
});

test("packed string literals decode hexadecimal, Unicode, and identity escapes", () => {
  const ast = parseSource('const message = "\\x41\\u0042\\u{1F600}\\q";');
  const literal = ast.kinds.findIndex((kind) => kind === SyntaxKind.StringLiteral);

  expect(literal).toBeGreaterThanOrEqual(0);
  expect(astLiteralIsValid(ast, literal)).toBe(true);
  expect(astLiteralText(ast, literal)).toBe("AB😀q");
});


test("packed string literals remove CRLF line continuations", () => {
  const ast = parseSource('const message = "left\\\r\nright";');
  const literal = ast.kinds.findIndex((kind) => kind === SyntaxKind.StringLiteral);

  expect(literal).toBeGreaterThanOrEqual(0);
  expect(astLiteralIsValid(ast, literal)).toBe(true);
  expect(astLiteralText(ast, literal)).toBe("leftright");
});

test("packed empty string literals remain valid zero-byte segments", () => {
  const ast = parseSource('const empty = "";');
  const literal = ast.kinds.findIndex((kind) => kind === SyntaxKind.StringLiteral);

  expect(literal).toBeGreaterThanOrEqual(0);
  expect(astLiteralIsValid(ast, literal)).toBe(true);
  expect(astLiteralText(ast, literal)).toBe("");
  expect(ast.literalLengths[literal]).toBe(0);
});

test("packed no-substitution template literals retain their content", () => {
  const ast = parseSource("const message = `template text`;");
  const literal = ast.kinds.findIndex((kind) => kind === SyntaxKind.NoSubstitutionTemplateLiteral);

  expect(literal).toBeGreaterThanOrEqual(0);
  expect(astLiteralIsValid(ast, literal)).toBe(true);
  expect(astLiteralText(ast, literal)).toBe("template text");
});


test("packed string literals reject malformed hexadecimal and Unicode escapes", () => {
  for (const source of [
    'const message = "\\x4";',
    'const message = "\\u12ZZ";',
    'const message = "\\u{110000}";',
    'const message = "\\01";',
  ]) {
    const ast = parseSource(source);
    const literal = ast.kinds.findIndex((kind) => kind === SyntaxKind.StringLiteral);
    expect(literal).toBeGreaterThanOrEqual(0);
    expect(astLiteralIsValid(ast, literal)).toBe(false);
  }
});

test("malformed source still fails before exposing a finalized AST", () => {
  const bytes = new Bytes(0);
  bytes.writeUtf8("const broken = [1;");
  expect(() => parse(bytes)).toThrow(SyntaxError);
});

function parseSource(source: string) {
  const bytes = new Bytes(0);
  bytes.writeUtf8(source);
  return parse(bytes);
}

test("computed class and type alias spans ignore delimiters inside nested bodies and strings", () => {
  const source = 'class Example { value = "}"; method() { return "{"; } } const after = 1; type Alias = { value: "a;b"; nested: Array<{ x: number }> }; const done = 2;';
  const ast = parseSource(source);
  const classNode = ast.kinds.findIndex((kind) => kind === SyntaxKind.ClassDeclaration);
  const typeNode = ast.kinds.findIndex((kind) => kind === SyntaxKind.TypeAliasDeclaration);

  expect(source.slice(ast.starts[classNode], ast.starts[classNode] + nodeLength(ast, classNode)))
    .toBe('class Example { value = "}"; method() { return "{"; } }');
  expect(source.slice(ast.starts[typeNode], ast.starts[typeNode] + nodeLength(ast, typeNode)))
    .toBe('type Alias = { value: "a;b"; nested: Array<{ x: number }> };');
});


test("native parser stores declaration and export syntax kinds together", () => {
  const source = new Bytes(0);
  source.writeUtf8("export const value = 1; let next = 2; var last = 3;");
  const ast = parse(source);
  const first = ast.firstChildren[0];
  const second = ast.nextSiblings[first];
  const third = ast.nextSiblings[second];
  expect(declarationModifierKind(ast.modifiers[first])).toBe(SyntaxKind.ConstKeyword);
  expect(exportModifierKind(ast.modifiers[first])).toBe(SyntaxKind.ExportKeyword);
  expect(declarationModifierKind(ast.modifiers[second])).toBe(SyntaxKind.LetKeyword);
  expect(exportModifierKind(ast.modifiers[second])).toBe(SyntaxKind.Unknown);
  expect(declarationModifierKind(ast.modifiers[third])).toBe(SyntaxKind.VarKeyword);
});
