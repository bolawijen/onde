import { expect, test } from "bun:test";
import { moduleDefinitions } from "../../node_modules/global";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import { Bytes } from "../../node_modules/bytes";
import { writeIntern, writeSymbolIntern } from "../../node_modules/codegen/name";
import { resolveGlobalMember } from "../../node_modules/codegen/global-modules";

test("JS API module and member names use compile-wide symbol IDs", () => {
  const ctx = createContext();
  const parseCtx = createParseContext(new Bytes());
  ctx.currentParseContext = parseCtx;
  const consoleId = writeIntern("console", ctx);
  const logId = writeIntern("log", ctx);

  expect(resolveGlobalMember(consoleId, logId, ctx)).toBeFunction();
  expect(ctx.namespaceIds).toContain(writeSymbolIntern("console", ctx));
  expect(ctx.namespaceMemberIds).toContain(writeSymbolIntern("log", ctx));
  expect(ctx.namespaceIds).toHaveLength(moduleDefinitions[0].length);

  const nameTokenCount = parseCtx.nameTokenIds.length;
  const nameSymbolCount = parseCtx.nameSymbolIds.length;
  const symbolCount = ctx.symbolStarts.length;
  expect(resolveGlobalMember(consoleId, logId, ctx)).toBeFunction();
  expect(parseCtx.nameTokenIds).toHaveLength(nameTokenCount);
  expect(parseCtx.nameSymbolIds).toHaveLength(nameSymbolCount);
  expect(ctx.symbolStarts).toHaveLength(symbolCount);
  expect(ctx.namespaceIds.every(id => Number.isInteger(id))).toBe(true);
  expect(ctx.namespaceMemberIds.every(id => Number.isInteger(id))).toBe(true);
});
