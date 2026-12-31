import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { createParseContext } from "../../node_modules/parser/parse";
import {
  pushLocalNameScope, popLocalNameScope, readLocalNameSlot, writeLocalNameSlot,
} from "../../node_modules/codegen/name";

function createSymbolContext() {
  const ctx = createContext();
  ctx.currentParseContext = createParseContext(new Bytes());
  return ctx;
}

test("local scopes reuse slot name IDs without a duplicate scope-name column", () => {
  const ctx = createSymbolContext();
  ctx.localNames = [];

  pushLocalNameScope(ctx);
  const outer = writeLocalNameSlot(12, ctx);
  pushLocalNameScope(ctx);
  const shadow = writeLocalNameSlot(12, ctx);
  const inner = writeLocalNameSlot(13, ctx);

  expect(outer).toBe(0);
  expect(shadow).toBe(1);
  expect(inner).toBe(2);
  expect(readLocalNameSlot(12, ctx)).toBe(shadow);
  expect(readLocalNameSlot(13, ctx)).toBe(inner);

  popLocalNameScope(ctx);
  expect(readLocalNameSlot(12, ctx)).toBe(outer);
  expect(readLocalNameSlot(13, ctx)).toBeUndefined();
  expect(ctx.localNames).toEqual([12, 12, 13]);
  expect(ctx.localNameScopeSlots).toEqual([outer]);
  popLocalNameScope(ctx);
  expect(ctx.localNameScopeSlots).toEqual([]);
});
