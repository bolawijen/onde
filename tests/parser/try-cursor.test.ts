import { expect, test } from "bun:test";
import { createParseContext } from "../../node_modules/parser/parse";
import { restore, save } from "../../node_modules/parser/try-cursor";
import { toBytes } from "../harness";

test("try cursor restores both byte offsets and distinguishes the first token from no token stream", () => {
  const parse = createParseContext(toBytes("try { work(); } finally {}"));
  for (const tokenIndex of [undefined, 0, 3]) {
    parse.index = 5;
    parse.tokenStart = 4;
    parse.tokenIndex = tokenIndex;
    const saved = save(parse);
    parse.index = 12;
    parse.tokenStart = 11;
    parse.tokenIndex = 6;
    restore(parse, saved);
    expect([parse.index, parse.tokenStart, parse.tokenIndex]).toEqual([5, 4, tokenIndex]);
  }
});
