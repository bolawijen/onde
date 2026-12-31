import { expect, test } from "bun:test";
import { SyntaxKind, syntaxKindName } from "../../node_modules/syntax";

test("syntax token diagnostics use symbolic names instead of numeric ids", () => {
  expect(syntaxKindName(SyntaxKind.CloseParenToken)).toBe("CloseParenToken");
  expect(syntaxKindName(SyntaxKind.InstanceOfKeyword)).toBe("InstanceOfKeyword");
  expect(syntaxKindName(SyntaxKind.EndOfFileToken)).toBe("EndOfFileToken");
  expect(syntaxKindName(-1)).toBe("UnknownSyntaxKind");
});
