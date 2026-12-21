import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { decodeUtf8 } from "../../node_modules/utf8";

function encodeUtf8(value: string): Bytes {
  const bytes = new Bytes(0);
  bytes.writeUtf8(value);
  return bytes;
}

test("decodeUtf8 decodes ASCII and multibyte UTF-8", () => {
  const bytes = encodeUtf8("Onde: café λ 😀");
  expect(decodeUtf8(bytes, 0, bytes.length)).toBe("Onde: café λ 😀");
});

test("decodeUtf8 respects byte slices around multibyte code points", () => {
  const bytes = encodeUtf8("xéλ😀y");
  expect(decodeUtf8(bytes, 1, bytes.length - 2)).toBe("éλ😀");
});

test("decodeUtf8 replaces an incomplete trailing sequence", () => {
  const bytes = new Bytes(Uint8Array.of(0xf0, 0x9f), 2);
  expect(decodeUtf8(bytes, 0, bytes.length)).toBe("�");
});
