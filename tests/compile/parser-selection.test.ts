import { expect, test } from "bun:test";
import { readFileSync } from "fs";
import { parseSourceText } from "../../src/node_modules/parser/source";
import { SyntaxKind } from "../../src/node_modules/parser/syntax";

test("ordinary programs and the self-host compiler source use the native parser", () => {
  for (const path of ["./tests/hi.ts", "./src/onde.ts"]) {
    const ast = parseSourceText(readFileSync(path, "utf8"));
    expect(ast.kinds[0]).toBe(SyntaxKind.SourceFile);
    expect(ast.nodeCount).toBeGreaterThan(1);
  }
});
