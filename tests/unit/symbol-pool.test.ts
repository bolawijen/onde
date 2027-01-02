import { expect, test } from "bun:test";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { readSymbolIntern, readSymbolText, writeIntern, writeSymbolIntern } from "../../node_modules/codegen/name";
import { propertyKeyId } from "../../node_modules/compiler/object-property-path";
import { createObjectLayout, objectPropertySlot } from "../../node_modules/codegen/tables";

test("module symbols stay outside the ELF data payload", () => {
  const compileCtx = createContext();
  const parseCtx = createParseContext(new Bytes());
  compileCtx.currentParseContext = parseCtx;
  const first = writeSymbolIntern("publicName", compileCtx);
  const duplicate = writeSymbolIntern("publicName", compileCtx);

  expect(first).toBe(duplicate);
  expect(readSymbolText(first, compileCtx)).toBe("publicName");
  expect(compileCtx.symbolPool.length).toBeGreaterThan(0);
  expect(parseCtx.nameTokenIds.length).toBe(0);
  expect(parseCtx.nameSymbolIds.length).toBe(0);
});

test("object property layout keys use compile-wide symbols across ParseContexts", () => {
  const compileCtx = createContext();
  const first = createParseContext(new Bytes());
  const second = createParseContext(new Bytes());

  compileCtx.currentParseContext = first;
  const alphaKey = propertyKeyId("alpha", compileCtx);
  expect(readSymbolIntern("alpha", compileCtx)).toBe(alphaKey);
  const layout = createObjectLayout([alphaKey], compileCtx);
  const alphaSlot = compileCtx.objectPropStarts[layout];

  compileCtx.currentParseContext = second;
  expect(writeIntern("beta", compileCtx)).toBe(0);
  expect(objectPropertySlot(layout, "beta", compileCtx)).toBe(-1);
  expect(objectPropertySlot(layout, "alpha", compileCtx)).toBe(alphaSlot);
});
