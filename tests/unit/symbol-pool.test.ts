import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { readSymbolText, writeSymbolIntern } from "../../node_modules/codegen/name";

test("module symbols stay outside the ELF data payload", () => {
  const compileCtx = createContext();
  const parseCtx = createParseContext(new Bytes());
  compileCtx.currentParseContext = parseCtx;
  const first = writeSymbolIntern("publicName", compileCtx);
  const duplicate = writeSymbolIntern("publicName", compileCtx);

  expect(first).toBe(duplicate);
  expect(readSymbolText(first, compileCtx)).toBe("publicName");
  expect(compileCtx.symbolPool.length).toBeGreaterThan(0);
  expect(parseCtx.internPool.length).toBe(0);
});
