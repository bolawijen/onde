import { expect, test } from "bun:test";
import { Bytes } from "../../node_modules/bytes";
import { createContext } from "../../node_modules/codegen/context";
import { captureSymbols, restoreSymbols } from "../../node_modules/codegen/checkpoint-symbols";
import { createParseContext } from "../../node_modules/parser/parse";

test("checkpoint restores compile and parse token buffers separately from intern pools", () => {
  const ctx = createContext();
  const parseCtx = createParseContext(Bytes());
  const tokenBuffer = Bytes(new Uint8Array([1, 2, 3]));
  parseCtx.tokens = tokenBuffer;
  ctx.currentParseContext = parseCtx;
  ctx.tokens = [tokenBuffer];

  const snapshot = createContext();
  captureSymbols(ctx, snapshot);

  ctx.tokens.push(Bytes(new Uint8Array([4])));
  parseCtx.tokens = Bytes(new Uint8Array([8]));

  restoreSymbols(snapshot, ctx);

  expect(ctx.tokens).toHaveLength(1);
  expect(ctx.tokens[0]).toBe(tokenBuffer);
  expect(ctx.currentParseContext?.tokens).toBe(tokenBuffer);
  expect(ctx.currentParseContext?.internPool).not.toBe(tokenBuffer);
});
