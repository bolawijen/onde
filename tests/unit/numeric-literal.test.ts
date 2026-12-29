import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { parseNumericLiteralValue } from "../../node_modules/parser/number";

function valueOf(text: string): number {
  const bytes = new Bytes(new TextEncoder().encode(text));
  return parseNumericLiteralValue(bytes, 0, bytes.length);
}

test("source numeric parser handles decimal separators", () => {
  expect(valueOf("1_234_567")).toBe(1_234_567);
});

test("source numeric parser handles base-prefixed integers", () => {
  expect(valueOf("0xff_ff")).toBe(0xffff);
  expect(valueOf("0b1010_0101")).toBe(0b10100101);
  expect(valueOf("0o7_755")).toBe(0o7755);
});

test("source numeric parser handles decimal fractions and exponents", () => {
  expect(valueOf("12.5")).toBe(12.5);
  expect(valueOf("1.25e2")).toBe(125);
});
