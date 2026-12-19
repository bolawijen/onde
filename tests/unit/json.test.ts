import { expect, test } from "bun:test";
import {
  JSON_ARRAY, JSON_FALSE, JSON_MISSING, JSON_NULL, JSON_NUMBER, JSON_OBJECT, JSON_STRING, JSON_TRUE,
  parseJson,
} from "../../node_modules/json";

test("JSON reads nested values from flat SoA nodes", () => {
  const document = parseJson('{"name":"onde","meta":{"version":"0.1"},"items":[1,true,null,{"value":3}]}');
  const name = document.property(document.root, "name");
  const items = document.property(document.root, "items");
  expect(document.kind(document.root)).toBe(JSON_OBJECT);
  expect(document.string(name)).toBe("onde");
  expect(document.string(document.propertyPath(document.root, ["meta", "version"]))).toBe("0.1");
  expect(document.kind(items)).toBe(JSON_ARRAY);
  expect(document.number(document.element(items, 0))).toBe(1);
  expect(document.kind(document.element(items, 1))).toBe(JSON_TRUE);
  expect(document.kind(document.element(items, 2))).toBe(JSON_NULL);
  const nested = document.element(items, 3);
  expect(document.number(document.property(nested, "value"))).toBe(3);
  const missing = document.property(document.root, "missing");
  expect(missing).toBe(JSON_MISSING);
  expect(document.kind(missing)).toBe(JSON_MISSING);
});

test("JSON decodes strings lazily, preserves negative zero, and keeps raw spans", () => {
  const document = parseJson('{"text":"line\\n\\u0041","zero":-0}');
  const text = document.property(document.root, "text");
  const zero = document.property(document.root, "zero");
  expect(document.kind(text)).toBe(JSON_STRING);
  expect(document.string(text)).toBe("line\nA");
  expect(document.raw(text)).toBe('"line\\n\\u0041"');
  expect(Object.is(document.number(zero), -0)).toBe(true);
});

test("JSON handles duplicate keys, escaped keys, and __proto__ as ordinary data", () => {
  const document = parseJson('{"same":1,"same":2,"na\\u006de":"onde","__proto__":{"safe":true}}');
  expect(document.number(document.property(document.root, "same"))).toBe(2);
  expect(document.string(document.property(document.root, "name"))).toBe("onde");
  const proto = document.property(document.root, "__proto__");
  expect(document.boolean(document.property(proto, "safe"))).toBe(true);
});

test("JSON supports scalar roots and unescaped Unicode line separators", () => {
  expect(parseJson('"root"').string(0)).toBe("root");
  expect(parseJson("true").kind(0)).toBe(JSON_TRUE);
  expect(parseJson("false").kind(0)).toBe(JSON_FALSE);
  expect(parseJson('"left' + String.fromCharCode(0x2028) + 'right"').string(0))
    .toBe("left" + String.fromCharCode(0x2028) + "right");
  expect(parseJson("42").kind(0)).toBe(JSON_NUMBER);
});

test("JSON rejects comments, single quotes, unquoted keys, and trailing commas", () => {
  for (const source of [
    '{"value":1,// comment\n"next":2}',
    "{'value':1}",
    "{value:1}",
    '{"value":1,}',
  ]) expect(() => parseJson(source)).toThrow(SyntaxError);
});

test("JSON rejects malformed numbers and string escapes", () => {
  for (const source of ["01", ".5", "1.", "1e", '"unterminated', '"\\x20"']) {
    expect(() => parseJson(source)).toThrow(SyntaxError);
  }
});
