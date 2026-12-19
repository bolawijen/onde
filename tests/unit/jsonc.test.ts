import { expect, test } from "bun:test";
import { JSON_OBJECT, parseJsonc } from "../../node_modules/json";

test("JSONC parses line and block comments", () => {
  const document = parseJsonc(`{
    // compiler target
    "name": "onde",
    /* version */
    "version": 1
  }`);
  expect(document.kind(document.root)).toBe(JSON_OBJECT);
  expect(document.string(document.property(document.root, "name"))).toBe("onde");
  expect(document.number(document.property(document.root, "version"))).toBe(1);
});

test("JSONC permits trailing commas in objects and arrays", () => {
  const document = parseJsonc('{"values":[1,2,],}');
  const values = document.property(document.root, "values");
  expect(document.number(document.element(values, 0))).toBe(1);
  expect(document.number(document.element(values, 1))).toBe(2);
});

test("JSONC keeps strict JSON strings, keys, and number syntax", () => {
  for (const source of [
    "{'single':1}",
    "{unquoted:1}",
    '{"value":+1}',
    '{"value":0x10}',
  ]) expect(() => parseJsonc(source)).toThrow(SyntaxError);
});

test("JSONC accepts a UTF-8 BOM and rejects malformed comments or trailing input", () => {
  expect(parseJsonc("\ufeff{\"value\":1}").number(1)).toBe(1);
  expect(() => parseJsonc('{"value":1} /* missing end')).toThrow(SyntaxError);
  expect(() => parseJsonc('{"value":1} trailing')).toThrow(SyntaxError);
});
