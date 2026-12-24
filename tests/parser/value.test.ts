import { nodeLength, numericLiteralIsSafeInteger, numericLiteralValue } from "../../node_modules/ast";
import { test, expect } from "bun:test";
import { lexIntoColumns } from "../../node_modules/parser/lexer";
import { SyntaxKind, isPrefixKind } from "../../node_modules/syntax";
import { parse } from "../../node_modules/parser/parse";
import { readUtf8 } from "../../node_modules/utf8";
import { toBytes } from "../harness";
import { parentIndices } from "../harness";

test("accepts uppercase hexadecimal and binary prefixes", () => {
  const ast = parse(toBytes("[0Xff, 0B101];"));
  const values = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral ? [numericLiteralValue(ast, index)] : [],
  );
  expect(values).toEqual([255, 5]);
});
test("keeps a hexadecimal literal in one numeric token", () => {
  const source = toBytes("0x400000");
  const capacity = source.length + 1;
  const kinds = new Uint8Array(capacity);
  const starts = new Uint32Array(capacity);
  const lengths = new Uint32Array(capacity);
  const tokenCount = lexIntoColumns(source, kinds, starts, lengths);
  expect(Array.from(kinds.slice(0, tokenCount))).toEqual([SyntaxKind.NumericLiteral, SyntaxKind.EndOfFileToken]);
  expect(Array.from(starts.slice(0, tokenCount))).toEqual([0, 8]);
  expect(Array.from(lengths.slice(0, tokenCount))).toEqual([8, 0]);
});

test("preserves a string literal and its source span", () => {
  for (const [source, kind, expectedText] of [
    ["'text';", SyntaxKind.StringLiteral, "'text'"],
    ['"text";', SyntaxKind.StringLiteral, '"text"'],
    ["`text`;", SyntaxKind.NoSubstitutionTemplateLiteral, "`text`"],
  ] as const) {
    const ast = parse(toBytes(source));
    const literal = ast.kinds.indexOf(kind);
    expect(literal).toBeGreaterThan(0);
    expect(parentIndices(ast)[literal]).toBe(1);
    expect(readUtf8(ast.source, ast.starts[literal], nodeLength(ast, literal))).toBe(expectedText);
  }
});

test("keeps binary, octal, decimal, and hexadecimal literals as numeric tokens", () => {
  const source = toBytes("0b101010 0o755 42 0x2a");
  const capacity = source.length + 1;
  const kinds = new Uint8Array(capacity);
  const starts = new Uint32Array(capacity);
  const lengths = new Uint32Array(capacity);
  const tokenCount = lexIntoColumns(source, kinds, starts, lengths);
  expect(Array.from(kinds.slice(0, tokenCount))).toEqual([
    SyntaxKind.NumericLiteral, SyntaxKind.NumericLiteral, SyntaxKind.NumericLiteral,
    SyntaxKind.NumericLiteral, SyntaxKind.EndOfFileToken,
  ]);
  expect(Array.from(lengths.slice(0, tokenCount))).toEqual([8, 5, 2, 4, 0]);
});

test("parses numeric values in an array literal", () => {
  const ast = parse(toBytes("([0b101010, 0o755, 42, 0x2a]);"));
  const values = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral ? [numericLiteralValue(ast, index)] : [],
  );
  expect(ast.kinds).toContain(SyntaxKind.ArrayLiteralExpression);
  expect(values).toEqual([42, 493, 42, 42]);
});

test("parses numeric values in an object literal", () => {
  const ast = parse(toBytes("({ binary: 0b101010, octal: 0o755, decimal: 42, hex: 0x2a });"));
  const values = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral ? [numericLiteralValue(ast, index)] : [],
  );
  expect(ast.kinds).toContain(SyntaxKind.ObjectLiteralExpression);
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.PropertyAssignment)).toHaveLength(4);
  expect(values).toEqual([42, 493, 42, 42]);
});

test("parses object spread properties", () => {
  const ast = parse(toBytes("const options = { ...defaults, notes: [...items] };"));
  expect(ast.kinds).toContain(SyntaxKind.SpreadAssignment);
  expect(ast.kinds).toContain(SyntaxKind.ArrayLiteralExpression);
});

test("parses string and numeric object property names", () => {
  const ast = parse(toBytes('const escapes = { "\\\\": "\\\\", 0: "zero", name: "text" };'));
  expect(ast.kinds).toContain(SyntaxKind.StringLiteral);
  expect(ast.kinds).toContain(SyntaxKind.NumericLiteral);
  expect(ast.kinds.filter((kind) => kind === SyntaxKind.PropertyAssignment)).toHaveLength(3);
});

test("rejects unsupported computed object property names", () => {
  expect(() => parse(toBytes("const value = { [key]: 1 };"))).toThrow(/object property name/);
});

test("rejects an object spread without a value", () => {
  expect(() => parse(toBytes("const options = { ... };"))).toThrow();
});

test("parses type assertions after array and object literals", () => {
  for (const [source, kind] of [
    ["const values = [1, 2] as const;", SyntaxKind.ArrayLiteralExpression],
    ["const record = { ready: true } as const;", SyntaxKind.ObjectLiteralExpression],
  ] as const) {
    const ast = parse(toBytes(source));
    expect(ast.kinds).toContain(kind);
  }
});

test("parses optional element access", () => {
  const ast = parse(toBytes("const count = newExpr.arguments?.[0];"));
  expect(ast.kinds).toContain(SyntaxKind.OptionalElementAccessExpression);
});

test("parses comma expressions inside parentheses", () => {
  const ast = parse(toBytes("const result = (load(), value);"));
  expect(ast.kinds).toContain(SyntaxKind.CommaListExpression);
});

test("rejects a trailing comma in a parenthesized expression", () => {
  expect(() => parse(toBytes("const result = (load(),);"))).toThrow(/expected expression after ','/);
});

test("includes empty element-access brackets in the source span", () => {
  for (const source of ["values[];", "values?.[];"]) {
    const ast = parse(toBytes(source));
    const access = Array.from(ast.kinds).findIndex((kind) =>
      kind === SyntaxKind.ElementAccessExpression || kind === SyntaxKind.OptionalElementAccessExpression);
    expect(access).toBeGreaterThanOrEqual(0);
    expect(nodeLength(ast, access)).toBe(source.slice(0, -1).length);
  }
});

test("keeps nested and chained element-access source spans", () => {
  for (const [source, expected] of [
    ["values[][1];", ["values[]", "values[][1]"]],
    ["values[0][1];", ["values[0]", "values[0][1]"]],
  ] as const) {
    const ast = parse(toBytes(source));
    const spans = Array.from(ast.kinds).flatMap((kind, index) =>
      kind === SyntaxKind.ElementAccessExpression
        ? [readUtf8(ast.source, ast.starts[index], nodeLength(ast, index))]
        : [],
    );
    expect(spans.sort((left, right) => left.length - right.length)).toEqual(expected);
  }
});

test("preserves optional element access without an index for compiler diagnostics", () => {
  const ast = parse(toBytes("const count = values?.[];"));
  const access = Array.from(ast.kinds).findIndex((kind) => kind === SyntaxKind.OptionalElementAccessExpression);
  expect(access).toBeGreaterThanOrEqual(0);
  const base = ast.firstChildren[access];
  expect(base).toBeGreaterThanOrEqual(0);
  expect(ast.nextSiblings[base]).toBe(-1);
});

test("rejects a type assertion without a type", () => {
  expect(() => parse(toBytes("const values = [] as;"))).toThrow(/expected type after 'as'/);
});

test("parses type assertions in both arms of a conditional expression", () => {
  const source = "const value = ready ? (candidate as Result) : (fallback as Result);";
  const ast = parse(toBytes(source));
  expect(ast.kinds).toContain(SyntaxKind.ConditionalExpression);
  expect(nodeLength(ast, ast.firstChildren[0])).toBe(source.length);
});

test("rejects a conditional expression without its colon", () => {
  expect(() => parse(toBytes("const value = ready ? candidate as Result fallback;")))
    .toThrow(/expected ':' in conditional expression/);
});

test("parses generic type arguments on constructor calls", () => {
  for (const source of ["new Set<string>();", "new Map<string, Set<number>>();"]) {
    const ast = parse(toBytes(source));
    expect(ast.kinds).toContain(SyntaxKind.NewExpression);
    expect(nodeLength(ast, ast.firstChildren[0])).toBe(source.length);
  }
});

test("rejects incomplete constructor type arguments", () => {
  expect(() => parse(toBytes("new Set<string();"))).toThrow(/expected '>'/);
});

test("parses spread elements in array literals", () => {
  const ast = parse(toBytes("const values = [first, ...rest];"));
  const spread = ast.kinds.indexOf(SyntaxKind.SpreadElement);
  expect(spread).toBeGreaterThanOrEqual(0);
  expect(nodeLength(ast, spread)).toBe("...rest".length);
});

test("rejects an empty array spread element", () => {
  expect(() => parse(toBytes("const values = [...];"))).toThrow(SyntaxError);
});

test("lexes regular expressions without confusing division", () => {
  const regex = parse(toBytes("const pattern = /[_\\d]+/gi;"));
  const literal = regex.kinds.indexOf(SyntaxKind.RegularExpressionLiteral);
  expect(literal).toBeGreaterThanOrEqual(0);
  expect(nodeLength(regex, literal)).toBe("/[_\\d]+/gi".length);

  const division = parse(toBytes("const ratio = 10 / 2;"));
  expect(division.kinds).toContain(SyntaxKind.SlashToken);
  expect(division.kinds).not.toContain(SyntaxKind.RegularExpressionLiteral);
});

test("lexes a regular expression after a prefix negation", () => {
  const ast = parse(toBytes("const valid = !/^[\\da-f]+$/.test(text);"));
  expect(ast.kinds).toContain(SyntaxKind.RegularExpressionLiteral);
  expect(ast.kinds).toContain(SyntaxKind.ExclamationToken);
});

test("rejects an unterminated regular expression", () => {
  expect(() => parse(toBytes("const pattern = /unterminated;")))
    .toThrow(/unterminated regular expression/);
});

test("parses spread arguments in calls and constructors", () => {
  for (const source of ["push(first, ...values);", "new List(...values);"]) {
    const ast = parse(toBytes(source));
    expect(ast.kinds).toContain(SyntaxKind.SpreadElement);
  }
});

test("rejects a call spread without a value", () => {
  expect(() => parse(toBytes("push(...);"))).toThrow(SyntaxError);
});

test("parses bitwise-not as a prefix operator", () => {
  const ast = parse(toBytes("const mask = ~flags;"));
  const expression = ast.kinds.indexOf(SyntaxKind.TildeToken);
  expect(expression).toBeGreaterThanOrEqual(0);
});

test("rejects bitwise-not without an operand", () => {
  expect(() => parse(toBytes("const mask = ~;"))).toThrow(/expected literal or identifier/);
});

test("parses other scalar values in array and object literals", () => {
  const array = parse(toBytes('(["text", true, false, null, undefined, -1244, +121, 1.5, 1_200]);'));
  const object = parse(toBytes('({ text: "text", yes: true, no: false, nil: null, missing: undefined, negative: -1244, positive: +121, ratio: 1.5, count: 1_200 });'));
  const scalarKinds = [
    SyntaxKind.StringLiteral,
    SyntaxKind.TrueKeyword,
    SyntaxKind.FalseKeyword,
    SyntaxKind.NullKeyword,
    SyntaxKind.Identifier,
    SyntaxKind.UnaryMinus,
    SyntaxKind.UnaryPlus,
    SyntaxKind.NumericLiteral,
  ];

  for (const ast of [array, object]) {
    for (const kind of scalarKinds) expect(ast.kinds).toContain(kind);
    const numericValues = Array.from(ast.kinds).flatMap((kind, index) =>
      kind === SyntaxKind.NumericLiteral
        ? [numericLiteralValue(ast, index)]
        : [],
    );
    const unaryOperators = Array.from(ast.kinds).filter(isPrefixKind);
    expect(numericValues).toEqual([1244, 121, 1.5, 1200]);
    expect(unaryOperators).toEqual([SyntaxKind.UnaryMinus, SyntaxKind.UnaryPlus]);
  }
  expect(array.kinds).toContain(SyntaxKind.ArrayLiteralExpression);
  expect(object.kinds.filter((kind) => kind === SyntaxKind.PropertyAssignment)).toHaveLength(9);
});

test("parses decimal, exponent, radix, and BigInt literal values from bytes", () => {
  const ast = parse(toBytes("[1_234, 1.25, .5, 1., .5e+1, 1e3, 0xff, 0b101, 0o17, 123n, 0xffn];"));
  const values = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral || kind === SyntaxKind.BigIntLiteral
      ? [numericLiteralValue(ast, index)]
      : [],
  );
  expect(values).toEqual([1234, 1.25, 0.5, 1, 5, 1000, 255, 5, 15, 123, 255]);
});

test("decimal exponent scaling handles positive and negative powers of ten", () => {
  const ast = parse(toBytes("[1e20, 1e-20];"));
  const values = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral ? [numericLiteralValue(ast, index)] : [],
  );

  expect(values).toEqual([1e20, 1e-20]);
  expect(Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral ? [numericLiteralIsSafeInteger(ast, index)] : [],
  )).toEqual([false, false]);
});

test("decimal byte parsing matches binary64 rounding for 17-digit values", () => {
  const ast = parse(toBytes(
    "[5.202476236914726e-258, 5.716221621001943e230, " +
    "8.435374655235775e-181, 755312.2060114382, 4.52367973385206e151];",
  ));
  const values = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral ? [numericLiteralValue(ast, index)] : [],
  );
  expect(values).toEqual([
    5.202476236914726e-258,
    5.716221621001943e230,
    8.435374655235775e-181,
    755312.2060114382,
    4.52367973385206e151,
  ]);
});

test("clamps large numeric exponents without a nested Math.min call", () => {
  const ast = parse(toBytes("[1e999999, 1e-999999];"));
  const values = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.NumericLiteral ? [numericLiteralValue(ast, index)] : [],
  );
  expect(values[0]).toBe(Infinity);
  expect(values[1]).toBe(0);
});
test("rejects misplaced numeric separators and incomplete exponents", () => {
  for (const literal of ["1__2", "1_", "1_.2", "1._2", "1e", "1e+", "1e_2", "0x_FF", "0b1_"]) {
    expect(() => parse(toBytes(`[${literal}];`))).toThrow();
  }
});

test("checks the exact safe-integer boundary for BigInt literals", () => {
  const ast = parse(toBytes("[9007199254740991n, 9007199254740992n];"));
  const nodes = Array.from(ast.kinds).flatMap((kind, index) =>
    kind === SyntaxKind.BigIntLiteral ? [index] : [],
  );

  expect(nodes).toHaveLength(2);
  expect(nodes.map(node => numericLiteralValue(ast, node))).toEqual([
    9007199254740991,
    9007199254740992,
  ]);
  expect(nodes.map(node => numericLiteralIsSafeInteger(ast, node))).toEqual([
    true,
    false,
  ]);
});

test("checks safe integer numeric tokens directly from source bytes", () => {
  const cases: Array<[string, boolean]> = [
    ["0", true],
    ["1_000", true],
    ["0xff", true],
    ["0x1fffffffffffff", true],
    ["0x20000000000000", false],
    ["0b101", true],
    ["0o77", true],
    ["1.2e1", true],
    ["1.20e1", true],
    ["120e-1", true],
    ["100000000000000000000e-20", true],
    ["9007199254740991", true],
    ["90071992547409910e-1", true],
    ["9007199254740992", false],
    ["1.5", false],
    ["1e-1", false],
    ["1e16", false],
  ];
  for (const [literal, expected] of cases) {
    const ast = parse(toBytes(`[${literal}];`));
    const node = ast.kinds.findIndex(kind => kind === SyntaxKind.NumericLiteral);
    expect(numericLiteralIsSafeInteger(ast, node), literal).toBe(expected);
  }
});
