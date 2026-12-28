import { expect, test } from "bun:test";
import { readFileSync } from "fs";
import { parseSourceText } from "../../node_modules/parser/source";
import { Bytes } from "../../node_modules/bytes";
import { eat } from "../../node_modules/parser/lexer";
import { SyntaxKind } from "../../node_modules/syntax";

test("ordinary programs and compiler source are tokenized by the source lexer", () => {
  for (const path of ["./tests/hi.ts", "./node_modules/compiler/index.ts"]) {
    const source = readFileSync(path, "utf8");
    expect(() => parseSourceText(source)).not.toThrow();

    const bytes = new Bytes(0);
    bytes.writeUtf8(source);
    const cursor = { source: bytes, index: 0, tokenStart: 0 };
    let count = 0;
    while (eat(cursor) !== SyntaxKind.EndOfFileToken) count++;
    expect(count).toBeGreaterThan(1);
  }
});
