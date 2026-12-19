import { expect, test } from "bun:test";
import { JSON_ARRAY, JSON_NUMBER, JSON_OBJECT, parseJson5 } from "../../node_modules/json";

test("JSON5 parses comments, identifier keys, and trailing commas", () => {
  const document = parseJson5(`{
    // line comment
    unquoted: 'single quoted',
    nested: [1, 2,],
    /* block comment */
  }`);
  const nested = document.property(document.root, "nested");
  expect(document.kind(document.root)).toBe(JSON_OBJECT);
  expect(document.string(document.property(document.root, "unquoted"))).toBe("single quoted");
  expect(document.kind(nested)).toBe(JSON_ARRAY);
  expect(document.number(document.element(nested, 1))).toBe(2);
});

test("JSON5 parses signed, fractional, hexadecimal, and non-finite numbers", () => {
  const document = parseJson5("[+1, .5, 5., 0x10, -0X10, Infinity, -Infinity, NaN]");
  const values = document.root;
  expect(document.number(document.element(values, 0))).toBe(1);
  expect(document.number(document.element(values, 1))).toBe(0.5);
  expect(document.number(document.element(values, 2))).toBe(5);
  expect(document.number(document.element(values, 3))).toBe(16);
  expect(document.number(document.element(values, 4))).toBe(-16);
  expect(document.number(document.element(values, 5))).toBe(Number.POSITIVE_INFINITY);
  expect(document.number(document.element(values, 6))).toBe(Number.NEGATIVE_INFINITY);
  expect(Number.isNaN(document.number(document.element(values, 7)))).toBe(true);
  expect(document.kind(document.element(values, 0))).toBe(JSON_NUMBER);
  expect(document.kind(values)).toBe(JSON_ARRAY);
});

test("JSON5 decodes escapes and removes line continuations", () => {
  const document = parseJson5(String.raw`'line\
continued\x21'`);
  expect(document.string(document.root)).toBe("linecontinued!");
  const escaped = parseJson5(String.raw`{ 'escaped\u006bey': 'value\q' }`);
  expect(escaped.string(escaped.property(escaped.root, "escapedkey"))).toBe("valueq");
});

test("JSON5 accepts Unicode identifiers and extended whitespace", () => {
  const document = parseJson5("{ café: 1, 𐐀name: 2 }");
  expect(document.number(document.property(document.root, "café"))).toBe(1);
  expect(document.number(document.property(document.root, "𐐀name"))).toBe(2);
  expect(parseJson5("\u00a0[1]\u00a0").number(1)).toBe(1);
});

test("JSON5 rejects malformed numeric and string forms", () => {
  const invalidHexEscape = "'" + String.fromCharCode(0x5c) + "xQ0'";
  for (const source of ["01", "0x", "1e", "'unterminated", invalidHexEscape,
    "'line" + String.fromCharCode(0x2028) + "break'"]) {
    expect(() => parseJson5(source)).toThrow(SyntaxError);
  }
  expect(() => parseJson5("/* missing end")).toThrow(SyntaxError);
  expect(() => parseJson5("'" + String.fromCharCode(0x5c) + "01'")).toThrow(SyntaxError);
});
