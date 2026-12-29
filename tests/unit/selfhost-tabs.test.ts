import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Bytes } from "../../node_modules/bytes";
import { formatDiagnostic } from "../../node_modules/compiler/diagnostic-format";
import { parseSource } from "../../node_modules/parser/parse";

test("the native lexer accepts the diagnostic module used by bootstrap", () => {
  const path = new URL("../../node_modules/compiler/diagnostic.ts", import.meta.url);
  parseSource(new Bytes(readFileSync(path)));
});

test("diagnostics expand each tab in the prefix and highlighted span", () => {
  const src = new Bytes(new TextEncoder().encode("\t\ta\tb"));
  const report = formatDiagnostic(src, { start: 2, length: 3 }, { message: "bad", color: false });
  expect(report).toContain("1 |         a    b\n  |         ^^^^^^\n");
});
